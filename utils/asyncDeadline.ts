// Token refresh and App Check can wait before fetch sees its signal.
// For non-cancellable reads, apply the result only after this promise resolves.
export async function withDeadline<T>(
  ms: number, run: (signal: AbortSignal) => PromiseLike<T>, controller = new AbortController()
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new DOMException('Request timed out', 'TimeoutError'))
    }, ms)
  })
  try {
    return await Promise.race([run(controller.signal), timeout])
  } finally {
    clearTimeout(timer)
  }
}
