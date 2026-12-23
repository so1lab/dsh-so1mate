// Static instructions and a single, user-authorized metadata lookup. No paths,
// URLs or executable commands supplied by the model are accepted here.
const repo = 'https://github.com/so1lab/So1Mate'
const latest = 'https://api.github.com/repos/so1lab/So1Mate/releases/latest'
const zip = 'So1Mate-Windows-x64.zip'
const fallback = '离线时请查看随包 GUIDE.zh.md。官方版本与使用说明见 ' + repo + '/releases/latest 和 ' + repo + '#readme。'

const trouble = {
  unpaired: '未找到本机配对。已有守一桌伴请先启动并配对，无需重复安装。',
  invalid_pairing: '配对文件不正确，请在桌伴内重新配对。',
  '-32001': '配对已失效，请在桌伴内重新配对。',
  offline: '尚未连上桌伴，请启动现有程序后重试。',
  disabled: '桌伴未开启所需提醒、提问或自动回应权限，请核对授权。',
  upgrade_host: '当前桌伴尚不支持 agent-notice-v1，需要兼容的新版客户端。',
  upgrade_core: '守一桌伴核心暂未就绪或协议不匹配，请稍后重试并核对版本。'
}

export function localGuide(state) {
  if (state?.ok) return '本机守一桌伴已配对，通知协议可用。使用 so1mate_link 查询或关联当前会话，无需重装。'
  return [
    trouble[state?.reason] ?? '本机守一桌伴暂时不可用。请先检查安装、启动和授权状态。',
    '首次安装请选 Windows x64 官方程序，解压到本人确认的独立目录，不覆盖旧版或用户档案。',
    '首次启动由本人在「能力与扩展」中完成 DSH 配对。不可把配对文件或密钥发到会话里。',
    '请使用守一桌伴 v0.8.26 或更高版本，在扩展管理中安装 DeepSeek Harness 并点「配对 DSH」。只有在本机配对并通过协议检查后才可报告兼容。',
    fallback
  ].join(' ')
}

function verifiedMetadata(data) {
  if (data?.draft !== false || data?.prerelease !== false || typeof data.tag_name !== 'string' ||
      !/^v[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$/.test(data.tag_name) ||
      data.html_url !== repo + '/releases/tag/' + data.tag_name || !Array.isArray(data.assets)) return null
  const entries = data.assets.filter(item => item?.name === zip)
  if (entries.length !== 1) return null
  const a = entries[0]
  if (a.state !== 'uploaded' || a.browser_download_url !== repo + '/releases/download/' + data.tag_name + '/' + zip ||
      !Number.isSafeInteger(a.size) || a.size < 1 || typeof a.digest !== 'string' ||
      !/^sha256:[a-f0-9]{64}$/.test(a.digest)) return null
  return { version: data.tag_name, size: a.size, url: a.browser_download_url, digest: a.digest }
}

export async function lookupRelease(signal, request = fetch) {
  try {
    const result = await request(latest, {
      method: 'GET', redirect: 'error', credentials: 'omit',
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'dsh-so1mate' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(6000)])
    })
    if (!result.ok || !result.body) throw new Error()
    const chunks = []
    let length = 0
    for await (const chunk of result.body) {
      length += chunk.length
      if (length > 512 * 1024) throw new Error()
      chunks.push(chunk)
    }
    const release = verifiedMetadata(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    if (!release) return '官方包来源或 SHA-256 信息不完整，不提供辅助下载。' + fallback
    const [major, minor, patch] = release.version.slice(1).split('.').map(Number)
    if (major === 0 && (minor < 8 || (minor === 8 && patch <= 25))) {
      return '当前官方稳定版 ' + release.version + ' 早于双向通信功能。不要用它替换已配对的测试版。' + fallback
    }
    return [
      '官方稳定版本信息（尚未确认协议兼容）', JSON.stringify(release),
      '本工具仅查询元数据，不安装程序。先核对发行说明，向用户展示版本、来源、大小及目标目录。',
      '只有用户另行确认后，才可协助下载并核对字节数和 SHA-256；不匹配立即停止。',
      '解压到本人指定的全新目录，不自动执行程序或修改安全设置。'
    ].join(' ')
  } catch {
    return '未能读取官方稳定版信息。' + fallback
  }
}
