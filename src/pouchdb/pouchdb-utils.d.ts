export function adapterFun(
    name: string,
    callback: (...args: any[]) => unknown,
): (...args: any[]) => Promise<unknown>;
