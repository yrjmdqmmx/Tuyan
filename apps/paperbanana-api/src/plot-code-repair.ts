interface PlotRender {base64: string; error: string}
const pythonError = /^(?:Syntax|Indentation|Tab|Key|Value|Attribute|Name|Type|Index|ZeroDivision|UnboundLocal|Assertion|Import)Error\b/

// The closure owns the two-call budget across every version of one candidate.
export function createPlotRepair<T extends PlotRender>(render: (code:string)=>Promise<T>,
  repair: (code:string, error:string)=>Promise<string>, enabled:()=>boolean) {
  let remaining = 2
  return async (source:string) => {
    let code = source
    let rendered = await render(code)
    while (!rendered.base64 && remaining > 0 && enabled() && pythonError.test(rendered.error)) {
      remaining--
      const response = await repair(code, rendered.error.slice(0, 512))
      const corrected = (response.match(/```(?:python)?\s*([\s\S]*?)```/i)?.[1] ?? response).trim()
      if (!corrected || corrected === code || corrected.length > 100_000) break
      code = corrected
      rendered = await render(code)
    }
    return {code, rendered}
  }
}
