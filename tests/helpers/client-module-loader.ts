/** Capture browser client modules registered through DSH's `__ModuleLoader__` contract. */
export interface RegisteredClientModule {
  readonly id: string;
  readonly factory: (require: (specifier: string) => unknown) => Record<string, unknown>;
  readonly meta?: () => unknown;
}

const modules = new Map<string, RegisteredClientModule>();
const scope = globalThis as unknown as {
  window?: { __ModuleLoader__?: { load(module: RegisteredClientModule): void } };
};
scope.window ??= {};
scope.window.__ModuleLoader__ ??= {
  load(module) { modules.set(module.id, module); },
};

/** Read a module registered by a side-effect client bundle import. */
export function registeredClientModule(id: string): RegisteredClientModule | undefined {
  return modules.get(id);
}

/** Instantiate the captured factory; by default only bare client dependency-free modules load. */
export function loadRegisteredClientModule(id: string, requireFn?: (specifier: string) => unknown): Record<string, unknown> {
  const module = modules.get(id);
  if (module === undefined) throw new Error(`client module ${id} was not registered`);
  return module.factory(requireFn ?? ((specifier: string) => {
    throw new Error(`unexpected client require ${specifier}`);
  }));
}
