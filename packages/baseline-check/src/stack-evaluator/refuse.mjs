// A stand-in for something @alchemy.run/cloudflare exports that the checker does not model. Any use
// (call, construct, property read, yield, enumeration) throws an error that names it.
function refusal(path) {
  return new Error(
    `Cloudflare.${path} is not modelled by the checker, so a stack that uses it cannot be judged`,
  );
}

export function refuse(name) {
  const fail = () => {
    throw refusal(name);
  };
  return new Proxy(function refused() {}, {
    get: (_target, property) => {
      throw refusal(`${name}.${String(property)}`);
    },
    apply: fail,
    construct: fail,
    has: fail,
    ownKeys: fail,
    getOwnPropertyDescriptor: fail,
    getPrototypeOf: fail,
    set: fail,
  });
}
