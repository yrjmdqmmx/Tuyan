interface PlotRender {
  base64: string
  error: string
}
const pythonError =
  /^(?:Syntax|Indentation|Tab|Key|Value|Attribute|Name|Type|Index|ZeroDivision|UnboundLocal|Assertion|Import)Error\b/
export const PLOT_BUSY_MESSAGE = 'PLOT_WORKER_BUSY: 绘图服务容量已满，请稍后重试。'

// Capacity failures are independent of Python source. Throw before the
// candidate can enter either the code-fix loop or the visual critic loop.
export function assertPlotWorkerAvailable(status: number, error?: unknown) {
  if (
    status === 503 ||
    status === 429 ||
    (typeof error === 'string' &&
      /^(?:render capacity exceeded|(?:plot[- ]worker|render(?:er)?) (?:is )?busy|capacity (?:exceeded|exhausted)|service unavailable)\b/i.test(
        error.trim()
      ))
  ) {
    throw Object.assign(Error(PLOT_BUSY_MESSAGE), {
      statusCode: 503,
      businessCode: 'PLOT_WORKER_BUSY',
      failureStage: 'rendering',
      requestState: 'not_sent',
      recoveryAction: 'retry_request',
      retryAfterSeconds: 1
    })
  }
}

// The closure owns the two-call budget across every version of one candidate.
export function createPlotRepair<T extends PlotRender>(
  render: (code: string) => Promise<T>,
  repair: (code: string, error: string) => Promise<string>,
  enabled: () => boolean,
  prepare: (source: string) => string = (source) => source
) {
  let remaining = 2
  return async (source: string) => {
    let code = prepare(source)
    let rendered = await render(code)
    assertPlotWorkerAvailable(200, rendered.error)
    while (!rendered.base64 && remaining > 0 && enabled() && pythonError.test(rendered.error)) {
      remaining--
      const response = await repair(source, rendered.error.slice(0, 512))
      const corrected = (response.match(/```(?:python)?\s*([\s\S]*?)```/i)?.[1] ?? response).trim()
      if (!corrected || corrected === source || corrected.length > 100_000) break
      source = corrected
      code = prepare(source)
      rendered = await render(code)
      assertPlotWorkerAvailable(200, rendered.error)
    }
    return { code, rendered }
  }
}
