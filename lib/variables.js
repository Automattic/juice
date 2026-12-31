/**
 * Upper bound on how much variable substitution may grow a single value, so
 * nested references like `--b: var(--a) var(--a)` can't expand exponentially.
 */
const MAX_SUBSTITUTION_LENGTH = 64 * 1024;

/**
 * How many variables deep a reference chain is followed before giving up, so
 * a long `--b: var(--a); --c: var(--b); ...` chain can't overflow the stack.
 */
const MAX_DEPTH = 100;

/**
 * Mark the variables from `first` to the last pending one as a cycle, unless
 * one of them was reached through a fallback.
 */
const markCycle = (pending, first) => {
  let start = pending.length - 1;
  while (pending[start] !== first) {
    if (pending[start--].inFallback) return;
  }

  for (let i = start; i < pending.length; i++) pending[i].cyclic = true;
};

/**
 * Resolve a variable's value as an element sees it. The element that declares
 * the variable also gives the var() references in its value their meaning, so
 * an element further down only inherits the result.
 * Each variable is resolved once per element in a top-level replaceVariables()
 * call. The variables of a cycle, which (directly or indirectly) reference
 * themselves, are treated as having no value. A reference in a fallback makes
 * no cycle, as browsers only read a fallback that they need.
 */
const resolveVariable = (el, name, resolved, depth, inFallback) => {
  if (depth > MAX_DEPTH) return;

  let values = resolved.values.get(el);
  if (!values) resolved.values.set(el, values = new Map());

  let variable = values.get(name);
  if (variable) {
    // still pending means that everything resolved since then is a cycle
    if (variable.pending && !inFallback) markCycle(resolved.pending, variable);
    return variable.value;
  }

  values.set(name, variable = { pending: true, inFallback });
  resolved.pending.push(variable);
  let result;
  const owner = findDeclaringElement(el, name);
  if (owner === el) {
    const value = findVariableValue(el, name);
    result = value ? replaceVariables(el, value, resolved, depth) : undefined;
  } else if (owner) {
    result = resolveVariable(owner, name, resolved, depth, false);
  }
  resolved.pending.pop();
  variable.pending = false;
  variable.value = variable.cyclic ? undefined : result;

  return variable.value;
};

/**
 * Resolve a completed function call, given the text before its '(' and its
 * already-resolved content. Returns the replacement text.
 */
const resolveCall = (el, call, resolved, depth, state) => {
  const literal = `${call.prefix}(${call.content})`;

  if (call.name.toLowerCase() == 'var') {
    const comma = call.comma ?? call.content.length;
    // var(--name , default-value)
    const fallback = call.content.slice(comma + 1).trim();
    // a nested call before the comma can't be part of a variable name
    const varValue = call.callInArg
      ? undefined
      : resolveVariable(el, call.content.slice(0, comma).trim(), resolved, depth + 1, call.inFallback);

    // to a browser, a value that refers to a variable without one is invalid,
    // so the fallback applies. Without a fallback the reference is kept.
    const invalid = fallback && /var\s*\(/i.test(varValue);

    // found variable value
    if (varValue && !invalid && state.length + varValue.length <= MAX_SUBSTITUTION_LENGTH) {
      state.length += varValue.length;
      return varValue;
    }

    // use default value
    if (fallback) return fallback;
  }

  return literal;
};

/**
 * Replace css variables with their value
 *
 * Function calls are resolved from the inside out in a single left-to-right
 * pass: each '(' opens a frame, and its matching ')' resolves the frame's
 * content into its parent. A parenthesised group with no function name (or
 * one containing such a group) is left untouched.
 */
export const replaceVariables = (el, value, resolved = { values: new Map(), pending: [] }, depth = 0) => {
  const state = { length: value.length };
  const stack = [{ content: '' }];
  let segment = 0;

  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char !== '(' && char !== ')' && char !== ',') continue;

    const frame = stack[stack.length - 1];

    // the first top-level comma splits var(--name, default-value)
    if (char === ',') {
      if (frame.comma === undefined) frame.comma = frame.content.length + i - segment;
      continue;
    }

    if (char === '(') {
      // read the function name (letters/hyphens) sitting just before the '('
      let end = i - 1;
      while (end >= segment && /\s/.test(value[end])) end--;
      let start = end;
      while (start >= segment && /[a-z-]/i.test(value[start])) start--;
      start++;

      frame.content += value.slice(segment, start);
      stack.push({
        prefix: value.slice(start, i),
        name: start > end ? '' : value.slice(start, end + 1),
        content: '',
        literal: false,
        inFallback: frame.inFallback || (frame.comma !== undefined && frame.name?.toLowerCase() === 'var')
      });
      segment = i + 1;
      continue;
    }

    // unbalanced ')'
    if (stack.length === 1) continue;

    stack.pop();
    frame.content += value.slice(segment, i);
    segment = i + 1;

    const parent = stack[stack.length - 1];
    if (parent.comma === undefined) parent.callInArg = true;
    if (!frame.name || frame.literal) {
      parent.literal = true;
      parent.content += `${frame.prefix}(${frame.content})`;
    } else {
      parent.content += resolveCall(el, frame, resolved, depth, state);
    }
  }

  // close any frames left open by unbalanced '('
  let rest = value.slice(segment);
  for (let i = stack.length - 1; i > 0; i--) {
    rest = `${stack[i].prefix}(${stack[i].content}${rest}`;
  }

  return stack[0].content + rest;
};

const findDeclaringElement = (el, variable) => {
  while (el) {
    if (el.styleProps && variable in el.styleProps) {
      return el;
    }

    el = el.pseudoElementParent || el.parent;
  }
};

export const findVariableValue = (el, variable) => {
  const owner = findDeclaringElement(el, variable);
  if (!owner) return;

  // inlineDuplicateProperties keeps the overridden declarations in the chain too
  let prop = owner.styleProps[variable];
  let winner = prop;
  while ((prop = prop.nextProp)) {
    winner = prop.compare(winner);
  }

  return winner.value;
};
