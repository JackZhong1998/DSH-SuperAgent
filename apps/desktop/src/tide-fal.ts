/** Desktop-only FAL queue. The renderer never receives the configured key. */
const queue = 'https://queue.fal.run/fal-ai/'
type Payload = { action?: string; key?: string; id?: string; kind?: string; prompt?: string; image?: string }

/** Create a session-scoped media handler.
 * @param transport Outbound fetch implementation.
 * @param initialKey Optional host credential.
 * @returns JSON endpoint for the application protocol.
 */
export function createFalHandler(transport = fetch, initialKey = process.env.FAL_KEY) {
  let key = initialKey?.trim()
  return async (request: Request): Promise<Response> => {
    const error = (message: string) => Response.json({ error: message }, { status: 400 })
    // Electron can omit Origin on same-origin protocol requests. The custom
    // header forces cross-origin callers through a preflight, which we reject.
    const origin = request.headers.get('origin')
    if (request.method !== 'POST' || request.headers.get('x-tide-studio') !== '1'
      || (origin !== null && origin !== 'dsh-app://app')) return new Response(null, { status: 403 })
    try {
      const text = await request.text()
      if (text.length > 12000000) return error('参考图过大，请选用较小图片')
      const input = JSON.parse(text) as Payload
      if (input.action === 'configure') {
        if (typeof input.key !== 'string' || !/^[!-~]{0,512}$/u.test(input.key)) return error('请检查 FAL Key')
        key = input.key || initialKey?.trim()
        return Response.json({ configured: Boolean(key) })
      }
      if (input.action === 'ready') return Response.json({ configured: Boolean(key) })
      if (!key) return error('请在画布中设置 FAL Key')
      const image = input.kind === 'image'
      if (!image && input.kind !== 'video') return error('生成类型无效')
      const base = image ? 'flux' : 'wan'
      let path: string
      let method = 'GET'
      let body: string | undefined
      if (input.action === 'submit') {
        if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 4000) return error('提示词需为 1–4000 个字符')
        if (input.image !== undefined && (image || typeof input.image !== 'string'
          || !/^data:image\/(?:jpeg|png|webp);base64,[\w+/]+=*$/u.test(input.image))) return error('请使用 PNG、JPEG 或 WebP 参考图')
        path = image ? 'flux/schnell' : 'wan/v2.2-a14b/' + (input.image ? 'image-to-video' : 'text-to-video')
        method = 'POST'
        body = JSON.stringify({ prompt: input.prompt, image_url: input.image })
      } else {
        if (typeof input.id !== 'string' || !/^[\w-]{1,128}$/u.test(input.id)) return error('无效的生成任务')
        path = base + '/requests/' + input.id
        if (input.action === 'status') path += '/status'
        else if (input.action === 'cancel') { path += '/cancel'; method = 'PUT' }
        else if (input.action !== 'result') return error('未知操作')
      }
      const response = await transport(queue + path, {
        method, body: body ?? null, redirect: 'error', signal: AbortSignal.timeout(45000),
        headers: { Authorization: 'Key ' + key, 'Content-Type': 'application/json' },
      })
      if (!response.ok) {
        if ([401,403].includes(response.status)) return error('FAL 拒绝请求，请检查密钥和账户权限')
        if (response.status === 422) return error('FAL 无法处理本次输入，请调整提示词或参考图')
        return error('FAL 请求失败 (' + response.status + ')')
      }
      if (input.action === 'cancel') return Response.json({ cancelled: true })
      const data = await response.json() as { request_id?: string; status?: string; images?: {url:string}[]; video?: {url:string}; error?: unknown }
      if (data.error) return error('FAL 任务失败，请在控制台查看原因')
      if (input.action === 'result') {
        const url = new URL((image ? data.images?.[0]?.url : data.video?.url) ?? '')
        if (url.protocol !== 'https:' || !(url.hostname === 'fal.media' || url.hostname.endsWith('.fal.media'))) return error('媒体地址不可用')
        return Response.json({ url: url.href })
      }
      return Response.json({ id: data.request_id, status: data.status })
    } catch { return error('无法访问 FAL 或响应无效，请核对网络及任务状态') }
  }
}
