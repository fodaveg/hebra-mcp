/** Suelta el hilo: un `await` de la cola no llega, porque son microtareas y no deja correr a nadie. */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
