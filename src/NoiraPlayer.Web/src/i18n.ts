import { requestBridge } from './bridge';

export const languages = [
  { code: 'zh-CN', name: '简体中文' },
  { code: 'en-US', name: 'English' },
] as const;
export type Locale = typeof languages[number]['code'];
let language: Locale = 'zh-CN';

export function currentLanguage() {
  return languages.find(item => item.code === language) ?? languages[0];
}

export function useLanguage(locale: Locale) {
  language = locale;
  document.documentElement.lang = language;
}

export function bilingual(zh: string, en: string) {
  return language === 'zh-CN' ? zh : en;
}

export async function switchLanguage(next: Locale) {
  if (next === language) return;
  await requestBridge('settings.language', { language: next });
  useLanguage(next);
}

const english = {
  '语言': 'Language',
  '未能切换语言，请重试。': 'Could not change language. Try again.',
  '请填写服务器地址和用户名。': 'Enter a server address and username.',
  '请输入有效的 IP 或域名，端口范围为 1–65535。': 'Enter a valid IP or domain and a port from 1 to 65535.',
  '该剧暂无可播放的单集，请检查媒体库。': 'No episodes available. Check your library.',
  '未能加载选集，请返回后重试。': 'Couldn’t load episodes. Go back and try again.',
  '我的账户': 'My account',
  '无法加载 Emby 首页。': 'Couldn’t load Emby. Check the connection and refresh Home.',
  '部分首页内容暂时无法加载。': 'Some rows couldn’t load. Refresh Home to try again.',
  '登录已过期，请重新登录。': 'Session expired. Sign in again.',
  '服务器拒绝访问，请检查账户权限。': 'Access denied. Check your account permissions.',
  '该项目已不可用。': 'This item is no longer available.',
  'Emby 服务器暂时没有响应，请稍后重试。': 'Emby isn’t responding. Try again later.',
  '请求失败，请重试。': 'Request failed. Try again.',
  '无法连接到 Emby，请检查网络和服务器状态。': 'Can’t reach Emby. Check your network and server.',
  '连接超时，请重试。': 'Connection timed out. Try again.',
  '未能清除登录信息，请重试退出登录。': 'Could not clear your sign-in. Try signing out again.',
  '无法保存登录信息，请重试。': 'Could not save your sign-in. Try again.',
  '登录被拒绝，请检查用户名、密码或账号权限。': 'Sign-in denied. Check your username, password and account permissions.',
  '无法连接，请检查地址、协议和端口。': 'Can’t connect. Check the address, protocol and port.',
  '安全连接失败，请检查 HTTPS 设置和服务器证书。': 'Secure connection failed. Check HTTPS and the server certificate.',
  '连接超时，请检查服务器地址后重试。': 'Connection timed out. Check the server address and try again.',
  '登录失败，请检查服务器地址、用户名和密码。': 'Sign-in failed. Check the address, username and password.',
  '收藏': 'Favorites',
  '正在加载收藏…': 'Loading favorites…',
  '还没有收藏。': 'No favorites yet.',
  '暂时无法加载收藏。': 'Can’t load favorites right now.',
  '向上翻页': 'Page up',
  '向下翻页': 'Page down',
  '关闭': 'Close',
  '搜索': 'Search',
  '无法打开键盘，请按 A 重试。': 'Couldn’t open the keyboard. Press A to retry.',
  '正在搜索…': 'Searching…',
  '没有匹配的影片。': 'No matches found.',
  '搜索失败，请重试。': 'Search failed. Try again.',
  '搜索影片或剧集': 'Search movies and shows',
  '选集': 'Episodes',
  '选择季': 'Seasons',
  '片源': 'Source',
  '音轨': 'Audio',
  '字幕': 'Subtitles',
  '媒体信息': 'Media info',
  '章节': 'Chapters',
  '电影': 'Movie',
  '单集': 'Episode',
  '未能保存到 Emby，请重试。': 'Couldn’t save to Emby. Try again.',
  '特别篇': 'Specials',
  '切换季': 'Change season',
  '已看': 'Watched',
  '继续播放': 'Resume',
  '媒体概况': 'Overview',
  '导演': 'Director',
  '主演': 'Cast',
  '暂无片源': 'Unavailable',
  '播放': 'Play',
  '从头播放': 'Play from start',
  '已收藏': 'Favorited',
  '标记未看': 'Mark unwatched',
  '标记已看': 'Mark watched',
  '返回': 'Back',
  '视频': 'Video',
  '外挂': 'External',
  '不足 1 分钟': 'Under 1 min',
  '中文': 'Chinese',
  '简体中文': 'Simplified Chinese',
  '繁体中文': 'Traditional Chinese',
  '英语': 'English',
  '日语': 'Japanese',
  '韩语': 'Korean',
  '法语': 'French',
  '西班牙语': 'Spanish',
  '德语': 'German',
  '继续观看': 'Continue Watching',
  '接着看': 'Next Up',
  '媒体库': 'Libraries',
  '最近添加': 'Recently Added',
  '最近添加 · ': 'Latest in ',
  '上一部': 'Previous',
  '下一部': 'Next',
  '详情': 'Details',
  '正在加载媒体库…': 'Loading library…',
  '正在加载更多…': 'Loading more…',
  '查看详情 (I)': 'View details (I)',
  '剧集': 'Series',
  '首页': 'Home',
  '退出登录': 'Sign out',
  '正在连接媒体库…': 'Connecting to your library…',
  '重新连接': 'Reconnect',
  '请填写有效的域名、IP 或完整网址。': 'Enter a domain, IP or full URL.',
  '端口请留空或填写 1–65535。': 'Leave the port blank or use 1–65535.',
  '请填写用户名。': 'Enter your username.',
  '连接服务器': 'Connect to Emby',
  '服务器地址': 'Server address',
  '192.168.1.10 或 media.example': '192.168.1.10 or media.example',
  'HTTP 不加密登录信息，仅建议在可信局域网使用': 'HTTP sends credentials unencrypted. Use a trusted LAN.',
  '只需填写 IP 或域名，也可粘贴完整网址': 'Enter an IP, domain or full URL.',
  '连接协议': 'Connection protocol',
  '协议': 'Protocol',
  '端口': 'Port',
  '用户名': 'Username',
  '输入用户名': 'Enter username',
  '密码': 'Password',
  '无密码可留空': 'Leave blank if not required',
  '正在登录…': 'Signing in…',
  '登录 Emby': 'Sign in to Emby',
  '完成输入': 'Done',
  '移动': 'Move',
  '确认': 'Select',
  '（可选）': ' (optional)',
} as const;

export function t(key: keyof typeof english) {
  return bilingual(key, english[key]);
}
