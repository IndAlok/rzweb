// arguments for a tool out of its own schema: right ones, ones just beside it, and absurd ones.
import { edges, texts } from './random.mjs';

export function argumentsFrom(random, known) {
  const hex = () => random.chance(0.75) && known.addresses.size ? random.pick([...known.addresses]) : '0x' + (random.chance(0.5) ? random.below(0x5000) : random.pick(edges)).toString(16);
  const word = (key) => {
    const list = known[key];
    if (list?.length && random.chance(0.9)) return random.pick(list);
    if (/address|^at$|start|end|^base$|load_base|entry|from|^to$/.test(key)) return hex();
    if (/name|query|filter|type|old|pattern/.test(key) && random.chance(0.7)) return random.pick([...known.names]);
    return random.pick(texts);
  };
  function number(schema) {
    const { minimum = -(2 ** 31), maximum = 2 ** 31, exclusiveMinimum, exclusiveMaximum } = schema;
    const low = exclusiveMinimum !== undefined ? exclusiveMinimum + 1 : minimum, high = exclusiveMaximum !== undefined ? exclusiveMaximum - 1 : maximum;
    const value = random.chance(0.2) ? low : random.chance(0.1) ? high : random.chance(0.8) && low >= -1 ? low + random.few(Math.min(300, high - low + 1)) : low + random.below(high - low + 1);
    return Math.max(low, Math.min(high, value));
  }
  // `share` is how often something that the schema forbids is taken.
  function value(schema, key, share, depth = 0) {
    if (random.chance(share)) {
      return random.pick([null, true, -1, 0.5, 1e21, '', [], {}, [[]], random.pick(texts), random.pick(edges), -random.pick(edges), { __proto__: null, a: 1 }, 'x'.repeat(random.pick([10, 5000, 70000]))]);
    }
    if (schema.const !== undefined) return schema.const;
    if (schema.enum) return random.pick(schema.enum);
    const several = schema.anyOf ?? schema.oneOf;
    if (several) return value(random.pick(several), key, share, depth);
    if (schema.allOf) return Object.assign({}, ...schema.allOf.map(part => value(part, key, share, depth)));
    const type = Array.isArray(schema.type) ? random.pick(schema.type) : schema.type;
    switch (type) {
      case 'object': {
        const { properties = {}, required = [] } = schema;
        const found = {};
        for (const [name, part] of Object.entries(properties)) {
          if (required.includes(name) ? random.chance(share) : !random.chance(depth ? 0.5 : 0.35)) continue;
          found[name] = value(part, name, share, depth + 1);
        }
        if (random.chance(share)) found[random.pick(texts)] = random.pick(texts);
        return found;
      }
      case 'array': {
        const { minItems = 0, maxItems = 8 } = schema;
        const count = Math.min(maxItems, minItems + random.few(5));
        return Array.from({ length: count }, () => value(schema.items ?? {}, key, share, depth + 1));
      }
      case 'integer': return Math.floor(number(schema));
      case 'number': return random.chance(0.6) ? Math.floor(number(schema)) : number(schema);
      case 'boolean': return random.chance(0.5);
      case 'null': return null;
      case 'string': {
        const { minLength = 0, maxLength = 1e6, pattern } = schema;
        let text = String(word(key));
        if (pattern && !new RegExp(pattern, 'u').test(text)) text = /x/i.test(pattern) ? hex() : /0-9a-f/.test(pattern) ? 'ab'.repeat(random.few(10) + 1) : text;
        while (text.length < minLength) text += 'a';
        return text.slice(0, maxLength);
      }
      default: return random.pick([1, 'a', true, null]);
    }
  }
  // the arguments are always an object, everything else is refused by the protocol.
  return (schema, share) => {
    for (;;) {
      const found = value(schema, '', share);
      if (found && typeof found === 'object' && !Array.isArray(found)) return found;
    }
  };
}
