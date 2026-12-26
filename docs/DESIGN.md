---
version: "alpha"
name: "Noira - Artwork-Backed Matte Fluent"
description: "A dark Xbox/TV visual system for a personal Emby library, built on cool graphite matte chrome, artwork-backed blur only when real media color sits behind it, borderless controller focus, and sparse soft-violet signal color without retro-futurist glow."
colors:
  primary: "#252D35"
  on_primary: "#EEF3F6"
  play_accent: "#8B7CF6"
  secondary: "#8B7CF6"
  on_secondary: "#05070A"
  tertiary: "#84909A"
  neutral: "#05070A"
  canvas: "#05070A"
  canvas_alt: "#080D12"
  surface: "#10161C"
  surface_raised: "#202832"
  surface_overlay: "#D910161C"
  artwork_blur_surface: "#D910161C"
  artwork_blur_tint: "#33080D12"
  hairline: "#2E3944"
  guide_focus_fill: "#33202832"
  focus: "#EEF3F6"
  focus_fill: "#8068727A"
  card_focus_fill: "#4D68727A"
  high_visibility_focus_edge: "#66EEF3F6"
  success: "#8B7CF6"
  warning: "#D3A64A"
  error: "#D66A5F"
  danger: "#E05F5F"
  text: "#EEF3F6"
  text_muted: "#A9B3BA"
  text_subtle: "#73818C"
  scrim: "#D905070A"
  transparent: "#00000000"
  shell_rail: "#E6080D12"
  immersive_scrim: "#6605070A"
  chrome_hover: "#E6202832"
  chrome_pressed: "#F02B3540"
  hero_gradient_start: "#F205070A"
  hero_gradient_end: "#6605070A"
  library_artwork_wash: "#A6080D12"
  section_artwork_wash: "#9C080D12"
  artwork_dim: "#26000000"
  hero_poster_dim: "#1A000000"
  details_decision_tile: "#B810161C"
  details_decision_tile_selected: "#B8202832"
  details_decision_tile_focused: "#D8202832"
  modal_scrim: "#CC05070A"
  playback_drawer: "#F010161C"
  button_disabled_background: "#4D10161C"
  button_disabled_foreground: "#7AA9B3BA"
  button_hover_border: "#516170"
  button_disabled_border: "#332E3944"
typography:
  h1:
    fontFamily: "Segoe UI Variable Display"
    fontSize: "48px"
    fontWeight: "600"
    lineHeight: "56px"
    letterSpacing: "0"
  h2:
    fontFamily: "Segoe UI Variable Display"
    fontSize: "32px"
    fontWeight: "600"
    lineHeight: "40px"
    letterSpacing: "0"
  body_md:
    fontFamily: "Segoe UI Variable Text"
    fontSize: "18px"
    fontWeight: "400"
    lineHeight: "26px"
    letterSpacing: "0"
  label:
    fontFamily: "Segoe UI Variable Text"
    fontSize: "14px"
    fontWeight: "600"
    lineHeight: "18px"
    letterSpacing: "0"
  metadata:
    fontFamily: "Segoe UI Variable Text"
    fontSize: "15px"
    fontWeight: "400"
    lineHeight: "20px"
    letterSpacing: "0"
  mono:
    fontFamily: "Cascadia Mono"
    fontSize: "13px"
    fontWeight: "400"
    lineHeight: "18px"
    letterSpacing: "0"
rounded:
  xs: "2px"
  sm: "4px"
  md: "6px"
  lg: "8px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  xxl: "48px"
  tv_safe: "56px"
components:
  button_primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on_primary}"
    accentColor: "{colors.play_accent}"
    rounded: "{rounded.md}"
    padding: "20px 10px"
    height: "52px"
  button_secondary:
    backgroundColor: "{colors.surface_raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "20px 10px"
    height: "52px"
  focus_state:
    backgroundColor: "{colors.focus_fill}"
    textColor: "{colors.focus}"
    rounded: "{rounded.lg}"
    padding: "0"
  card_surface:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    padding: "0"
  overlay_panel:
    backgroundColor: "{colors.surface_overlay}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    padding: "{spacing.lg}"
  navigation_chrome:
    backgroundColor: "{colors.shell_rail}"
    defaultState: "top_tabs"
    invocation: "up_from_content_or_menu"
  section_title:
    fontSize: "24px"
    fontWeight: "600"
    textColor: "{colors.text}"
  list_artwork:
    defaultSize: "76px"
    compactSize: "64px"
    rounded: "{rounded.md}"
  immersive_viewer:
    scrim: "{colors.immersive_scrim}"
    controlBackgroundColor: "{colors.surface_overlay}"
    pageMargin: "56px 28px 56px 40px"
---

# Noira 电视界面设计

[文档首页](README.md) · [界面验收](qa/design-conformance-checklist.md)

界面采用深石墨色，主要色彩来自真实媒体。顶部 YAML 定义颜色、字体、间距和组件尺寸。WebView2 浏览页通过 React 与 CSS 应用这些语义，原生宿主和播放控件使用 XAML 资源。新增共享样式时先复用已有定义。

## 颜色与材质

- 常驻界面至少九成保持中性。正文使用 `text`，次要信息使用 `text_muted`。警告、错误和危险操作保留专用颜色。
- 柔紫色 `#8B7CF6` 用于播放、确认和进度。中等强调主题允许一个主播放或续播按钮使用纯色填充。普通选中态、设置滑块和海报焦点保持中性。
- 仅当背景有真实海报、剧照或视频可供采样时使用局部模糊。普通卡片文字用暗色渐变保护。背景缺失或合成成本过高时使用不透明或半透明的深色表面。
- 浏览页以电视安全区和清晰的文字层级为准。设计尺寸是布局起点，窄窗口与系统缩放下仍需保证关键信息可见。

### 桌面与电视的尺寸

- 桌面浏览区按最多 1360 CSS 像素的参考宽度计算字号。更宽时增加海报列数，文字沿用 `--detail-unit` 的上限。星轨页标题、服务器名称和次要信息分别对齐媒体库标题、海报名和元数据层级。添加与重登共用登录表单的字号。
- 横排 NOIRA 字标与图标作为一组缩放，图标宽度为字标字号的 2.05 倍，字距沿用顶栏。轨道随画幅扩展，明暗交界沿轨道切线，亮面朝向圆心。焦点环和字重标记当前操作目标，「当前使用」标记已生效的账号。
- Xbox 按 1920 × 1080 设计画幅等比缩放，保留四边 5% 的操作安全区。星轨的名称、操作和辅助信息按电视观看距离设置，不套用桌面字号上限。核对方向键与摇杆同向、A 确认、B 逐层返回和 X/Y 快捷键。参考 [Xbox 与电视布局](https://learn.microsoft.com/en-us/previous-versions/windows/uwp/xbox-apps/designing-for-tv)和[手柄交互](https://learn.microsoft.com/en-us/windows/uwp/ui-input/gamepad-and-remote-interactions)。

## 焦点与导航

焦点表示下一步操作的对象，选中态表示已经生效的选择。两者必须能同时辨认。优先用亮度、底色和轻微缩放突出焦点，必要时使用高可见度边缘。普通卡片不用发光外框。减少动态效果时仍能看清焦点。

- 区块由统一焦点系统管理。Web 在 FocusProvider 下使用 FocusScope、稳定的 scopeKey、orderedKeys 和 Focusable（编辑框用 useFocusableInput）；入口、边界、跨区、恢复与缺项回退由共享策略处理。禁止在页面追加方向键特判、手动设焦或伪造标记来绕开注册。原生控件加入对应的传输栏、菜单和输入策略。
- **页面声明动作，不监听按键。** 确认与详情由 Focusable 的 onSelect / onDetails 声明；编辑框绑定 useFocusableInput 返回的 inputProps。表单通过 useFormFocus 声明默认入口、校验失败字段和编辑完成顺序。键盘与手柄的切页、层级返回由 useBrowseInput 和全局输入策略统一裁决。鼠标快捷按钮只能用 PointerShortcut 代理同区已登记成员的操作；不新增方向键或 Tab 停靠点，上一项、下一项与方向键使用相同的移动规则。
- [Web 区块声明](../src/NoiraPlayer.Web/src/focus/regions.json)登记区块角色及归属。首页按声明顺序和可用行相邻，表单允许指定上下入口，海报网格按实际列数分行。复用现有区块语义时自动生成方向回归；新交互语义必须另有独立的用户路径。每次改页面都要按[UI 变更完成条件](qa/design-conformance-checklist.md#ui-变更完成条件)重新核对。
- **每次输入只有一个所有者。** 键盘与宿主输入在 FocusProvider 去重后进入同一个语义命令入口；原生手柄泵负责长按，不得把宿主消息再派发成键盘事件。页面只声明区块、可用成员、入口、出口和业务动作。[布局适配器](../src/NoiraPlayer.Web/src/focus/scopeNavigation.ts)把当前区块转换成行列，[方向策略](../src/NoiraPlayer.Web/src/focus/regionNavigation.ts)按同行、相邻行、显式出口的顺序裁决；没有合法出口或网格未能测量就停留。禁止新增第二套成员注册表、通用空间扫描/距离打分、方向回退、按键重复计时器或页面级焦点调度。
- **恢复是一次交接。** [入口策略](../src/NoiraPlayer.Web/src/focus/entryPolicy.ts)和[页面上下文](../src/NoiraPlayer.Web/src/focus/usePageFocus.ts)区分路由返回、临时层返回和异步入口。可操作控件注册完成后才消费恢复请求。目标未加载时等待；结果穷尽才允许按原序号回退；整行消失优先选相邻存活行；首屏加载失败优先重试。新输入撤销尚未交接的旧意图。刷新不强行覆盖用户刚做的新选择。搜索上下文只在当前路由栈内保留。
- **原生沿用同一所有权契约。** [播放导航](../src/NoiraPlayer.Core/Playback/PlaybackTransportNavigation.cs)管理传输栏、时间线及抽屉的交接。抽屉依[入口策略](../src/NoiraPlayer.Core/Playback/PlaybackMoreDrawerFocusPolicy.cs)选择可用控件；来源消失不得自动打开另一选择器。关闭、重开、编辑或焦点已转移时丢弃旧回调。XAML 负责报告控件状态和应用焦点，不能再维护第二份抽屉来源。
- 左右按同行顺序移动。上下进相邻非空行，优先正对目标，再就近对齐。连续向下穿过短行时从当前卡继续；内容不变且立即反向时回到出发卡，横移后以新卡为准。滚动及动画不改变按键语义，焦点完整可见。
- **视口属于焦点区块。** 每个 Web 区块在 regions.json 声明 viewport：固定导航 fixed、横排 rail、网格 tile、普通控件 control 或弹层 dialog。[视口适配器](../src/NoiraPlayer.Web/src/focus/focusViewport.ts)按实测导航栏、粘性标题与安全区做最小滚动。横排优先显示标题与完整视觉对象，空间不足先舍弃标题；电视横排按声明的可见槽位保留起点。卡片用不参与动画的 `data-focus-bounds` 声明最终视觉边界，首次滚动即到位；动画结束、布局变化及返回时只复核当前焦点，禁止因放大或标题位移二次补滚。禁止页面自行滚动补救。原生[播放布局](../src/NoiraPlayer.Core/Playback/PlaybackOverlayLayout.cs)为手动入口留位，标题、时间线和控制条整体缩放；抽屉独立滚动，优先显示完整行，空间允许时带上展开信息。
- **继续观看以整卡为单位。** 卡片是唯一焦点，播放提示和详情图标不是嵌套按钮。A / Enter 续播，X / I 查看详情；桌面详情热区复用卡片的次动作。高亮、滚动、恢复和命令目标必须是同一张卡。
- **图片按会话复用，形态独立。** 卡片和详情使用共享加载器；同一条目横图与海报分开记忆，新图解码成功前保留旧图。继续观看仅预取相邻卡片的横图。确认缺图（404/410）或海报比例不符才换候选，网络问题有限重试，不能把一次临时失败当作永久缺图。切换条目不得借用上一部的图片；退出登录清空会话缓存并丢弃迟到结果。
- **页签生命周期由浏览壳管理。** 路由表定义页签及归属。壳层统一切换：顶栏左右预览留在顶栏，肩键进入内容，空页留在对应顶栏，可重试错误进入重试。沿用全局输入优先级，禁止页面监听肩键、延时抢焦点或复制返回栈。
- **返回还原浏览位置，方向移动才做最小滚动。** [导航历史](../src/NoiraPlayer.Web/src/focus/navigationHistory.ts)统一处理页签和路由：入栈保存来源视口，替换当前页不覆盖来源，出栈只消费对应层；退出会话清空。快照只存尺寸、纵向位置、横排偏移和原控件锚点。布局未变时首帧即原位；上方内容变化时优先保留原卡屏幕位置。目标缺失、窗口变化或位置超出范围时由现有入口和视口策略兜底。禁止页面自存滚动值、延迟补滚或另建焦点恢复机制。
- **一个浏览页面，一个纵向视口。** 每页的 `main` 自己滚动；窗口和顶栏不随内容移动。横排与弹层仍按各自边界滚动。返回时只对当前页校正实际偏差，已在原位则不重写偏移。复用节点、释放后重建和布局变化共用上述导航历史，不建第二套快照。
- **只有一棵内容树参与导航。** [BrowseTabHost](../src/NoiraPlayer.Web/src/components/BrowseTabHost.tsx) 按[各页签的 keepAlive 配置](../src/NoiraPlayer.Web/src/navigation/browseTabs.ts)保留访问过的首页、媒体库和收藏，每个至多一页，库内列表占用媒体库槽。进入详情、搜索时保留这些槽位；详情和搜索本身按路由卸载。非活动页脱离文档，区块退出唯一的 FocusRuntime，不参与方向计算、自动入场、修复或外壳回调。历史不保存 DOM；数据有效性仍由会话目录缓存决定。
- **释放不等于重置导航。** 关闭某页签开关时离开即卸载。宿主内存用量上升到 High 或 OverLimit 时通过 `host.lifecycle / memory-pressure` 释放所有非活动页和可复用图片缓存，不打断前台页面或更改返回栈。再次访问时按原策略重建。退出会话释放所有页面和会话数据。
- **从详情或其他页签返回，已显示的卡片不应闪空。** 页签切换复用原节点；销毁页面时仅交接离开时视口内的已解码图片。按会话、卡片、横竖形态与候选地址匹配，首帧同步恢复，不等可见性回调。最多保留 36 个节点、按 RGBA 估算 48 MiB；不重置原图有效期，过期后最多再用 5 分钟作为后台刷新期间的占位。
- **首页「最近添加」按作品展示。** 只显示电影和整剧。剧卡以剧 ID 标识，展示剧名、优先剧海报，确认后进入普通详情页，手动选择「选集」才打开列表。按最新返回顺序保留首次出现的位置，缺位可按作品入库时间追加。服务端只给出少量可识别作品时允许短行，不以单集补位，不按剧名猜测归属。
- 总榜和分库的剧卡与电影卡等宽，聚焦只做普通海报高亮。进入详情沿用正常续播或默认剧集，不按最近入库集数改变播放目标。
- **剧集保留两层身份。** 有剧名时以剧名为主标题，季、集、单集名为副标题。剧、季是容器，不能传给原生播放。详情选集沿用 details-actions 和 details-panel，换季复用面板，选中后替换详情并聚焦播放，返回仍以原入口为准。直接打开某集不能被推荐集覆盖。
- **起播时即可改选。** 详情页已有的片源、音轨和字幕是菜单预览，不携带播放地址。原生端只复用同一会话、同一条目、15 秒内的未过滤 PlaybackInfo；否则重新请求。按最终服务端列表校验选择；加载中以最后一次有效选择为准，串行应用，不抢走打开中的菜单焦点。没有预览时等待可用数据。
- **进度跟影片或单集，选轨跟片源。** 同一账号和服务器的同一条目切换片源时保留最新有效播放时间，包括主动倒退；不能因为版本变了、默认源未定或上报未追平而从头播放。明确从头播放、章节跳转和完播语义不变。
- **续播卡跟剧，播放跟集。** 仅在继续观看区按 SeriesId 聚合同一部剧，首次取服务器排序最靠前的一集，不按同名合并。切换季集本身不改续播；播放器返回与请求单集匹配的有效进度后，原位更新剧卡、集名、封面和进度，保留焦点，并用目标集的 ID、片源和时间继续播放。播放返回不应取消同一详情页在途的选集和音轨请求。
- **浏览页可见不等于可接收输入。** 初次加载须等网页发出就绪通知；播放返回须确认本次返回编号，不能靠发送成功、过期回复或旧定时器推断。挂起期间不计超时。传输失败或确认超时后只允许操作原生重试入口，不重放上一次按键。再次启动应用只对可导航的已登录页面执行回首页，不得打断初始化、认证或播放交接。
- **一个编辑会话只有一份文字。** 登录、搜索均走同一编辑边界。Xbox 宿主接管期间 Web 保留外框与占位宽度，不绘制第二份文字、提示或光标；完成、取消或失败后恢复。桌面直接使用 Web 输入框。简体中文和英文都必须可辨识、可操作。
- **同一行文字不能因键盘弹出而跳动。** Web 按视口传递扣除左右内边距的文本区域和实际字号。XAML 以实测单行高度计算顶部留白，文本和占位符共用；键盘避让仍使用完整外框。登录、密码、搜索不得各自写死像素偏移。
- **登录页在输入前即可换语言。** 地址是初始焦点，向上到当前语言入口，向下到当前协议。切换语言不得重载登录表单或丢弃已填字段。用户明确指定的协议、端口和路径优先；禁止用凭据自动试探另一协议或端口。
- **浏览区只有一个焦点来源。** 每个 FocusProvider 由一个 [FocusRuntime](../src/NoiraPlayer.Web/src/focus/focusRuntime.ts)登记并提交当前成员。区块本身不是可操作成员。只有运行时可以写 data-focused 和同步 DOM 焦点；输入、视口、展开和翻页通过[只读接口](../src/NoiraPlayer.Web/src/focus/spatialOwner.ts)跟随提交。Tab、鼠标或编辑返回只能交给已登记且可用的节点。WebView 拒焦不撤销逻辑落点。同键重挂只更新节点，不重写位置记忆；显式恢复优先于卸载修复，弹窗返回在底层解除 inert 后消费。页面不监听 focus/blur 驱动导航或展示，编辑器的光标及输入法交接除外。
- **电视浏览按排区分明暗。** 同排内容保持原亮度，只有焦点卡浮起。其他排连同标题降至 48% 不透明度，焦点回到顶栏时所有内容排一起压暗。展开的继续观看卡不加反光，文字和续播按钮保持原尺寸。桌面浏览保留各排原亮度，系统高对比度模式使用轮廓标识焦点。
- **策略只处理数据。** 方向、入口、全局输入与恢复策略只接收键、顺序、几何数据和业务状态。React 与浏览器适配器负责登记、测量、同步焦点和滚动。[布局适配器](../src/NoiraPlayer.Web/src/focus/domLayout.ts)通过组件声明的 `data-focus-*` 标记测量位置，视觉类名、按钮配色与明暗归展示层管理。
- **排归属由焦点推导。** 首页横排直接用 CSS 读取 `data-focused`。网格每个有序键对应一个直接子项，禁用项仍占位。浏览界面的[网格明暗反馈](../src/NoiraPlayer.Web/src/components/useGridRowFeedback.ts)订阅当前焦点，复用方向导航的列数与分行算法。它只给同行项标记 `data-active-row`，离开时清除。焦点系统不读取此标记，卸载反馈后移动、确认、恢复和滚动仍应正常工作。
- **顶栏移动即切换。** 在首页、媒体库、收藏之间左右移动只需按一次，焦点保留在顶栏，向下进入当前内容。异步加载不能夺走焦点。三个页签共用一个滑动胶囊，焦点进入页签时提亮，离开后回到当前页并降低亮度。搜索和账户是命令，路过不自动执行。
- **选中不等于聚焦。** 顶栏页签、搜索、账户与续播、详情等操作共用同一套聚焦底色、外发光与文字光效。滑动胶囊仅承载页签底色，标签不叠第二层底色。离开顶栏后当前页只留低亮标记；海报保留浮起、输入框保留编辑轮廓。
- **焦点光晕属于控件的可见范围。** 原生播放选项将标签与选择框分行，焦点底色只覆盖选择框；光晕留白放在滚动内容内。Web 共用弹窗的首尾、两侧及吸顶标题下方都要留足光晕空间；滚动定位读取控件的滚动边距。空间不足先让出光晕，优先保证操作内容可见。
- **浏览加载共用底部提示。** 进入首页或详情、刷新、首次加载列表和搜索发起请求时，在屏幕底部居中显示「正在加载」和三条起伏的紫色短柱。底边距为屏高的 6%，留在电视安全区内。即使请求立即完成，也显示一个完整周期（680 ms）。重叠请求共用一个提示，完成后播完当前周期。缓存切页不触发，不占布局、不拦输入、不延迟展示结果。减少动态效果时短柱保持静止。读屏状态跟随实际请求，翻页进度就近显示，空状态等请求结束再判断，错误单独提示。
- **服务器与线路分开显示。** 一颗星球代表一份已保存的服务器登录。服务器显示名依次取本机别名、登录时取得的 Emby 名称、固定编号（例如“服务器 1”）。不展示用户名，也不以地址代替服务器名。线路名优先使用用户填写的名称，留空显示主机和非默认端口，管理列表保留完整地址。
- **线路由用户手动选择。** 首页右上角服务器菜单、星轨和播放控制栏共用一条当前线路。单线路不展示切换按钮，星球本身即可确认。管理线路可添加、编辑和删除，删除当前线路时明确指定替代项。添加不会切线，切换失败不改当前记录。播放器保留三键居中，播放和暂停使用图标及无障碍名称。多线路时保留片源快捷键。
- **播放快捷键直达各自列表。** 线路、片源、音轨和字幕各自打开一层选择列表。打开时聚焦当前项，移动焦点不提交，确认或取消后返回原按钮。「更多」打开播放选项表单，保留连续调整和查看播放信息的能力。快捷键和表单读取[同一份片源与轨道选项](../src/NoiraPlayer.Core/Playback/PlaybackTrackMenu.cs)。列表、确认和表单使用[共用抽屉](../src/NoiraPlayer.App/Views/PlaybackDrawer.cs)，尺寸、安全区、焦点光晕和滚动规则由这一层统一处理。
- **切换不是刷新。** 同一登录会话内切回已加载的页签，首帧展示已有内容，不以空白或加载提示替换。首页已发出的分库推荐可在后台补齐，不能改变用户当前页签。在首页再次确认才主动刷新首页。收藏变更、播放进度回写需同步到缓存或使相关列表失效。不保留离屏焦点区块；切换账号后不得复用上一会话的内容和位置。
- **页签分别记忆浏览位置。** LB/RB 切换后直接回到目标页签的内容焦点；顶栏左右切换时先保留顶栏焦点，向下才交还。记忆区块、成员、已进入的库与返回路径、页面纵向位置和横排起点，弹层和顶栏不得覆盖记录。库已移除时退回库列表，成员缺失沿用统一回退。相同布局和缓存命中时首帧就位，不允许先回顶部、展开错误卡片或重播聚焦动画。切换回归必须从实际滚动过的位置开始，逐帧检查唯一焦点、滚动和卡片几何，不得只断言最终落点。
- **一次 B 只退一层。** Xbox 手柄和 WebView 的返回、肩键事件在公共输入层按同一次按压配对，长按、重复和迟到的映射事件不能再次触发。关闭弹层回到原入口；松开再按立即生效。回归覆盖两种到达顺序、缺失松键、快速二次按下与播放启动失败后的焦点恢复。
- **区分登录、访问权限与连接故障。** 启动恢复上次选择的账号和线路。确认该账号过期时直接进入只读地址的重登页，返回可选其他服务器。普通 401 由宿主复核，家长控制和 403 单独提示。网络失败保留导航和线路入口。首页请求全部失败时提供重试。过期客户端的异步回调不能影响新账户。
- **数据刷新与页面返回各自处理。** 重登成功后重新读取当前账号的首页和媒体库，保留原线路菜单或编辑草稿，等待用户再次确认。播放返回先更新本地进度，首页可见时只补读继续观看和接着看。已完成的电影不能被服务端的过时记录重新放回继续观看。
- **语言覆盖交互语义。** 登录和账户入口显示当前语言，共用语言选择面板。按语言清单显示各自的自称，目前仅简体中文和 English。打开时定位已选项，勾选与焦点分离；确认才保存，取消或重选当前项返回原入口。Web 文档语言、原生控件语言、读屏名称、错误提示和可见文案应一致。媒体标题和服务器提供的轨道名保留原文。
- **方向输入先归一化，再统一连发。** 十字键优先；同方向在十字键和左摇杆间接替时沿用同一次按住。方向首次按下移动一步，按住 400 ms 后开始连发，之后每 120 ms 最多一次，松开停止，不补发积压事件。来源仅供诊断，浏览、原生播放和进度操作不得按来源或偏转力度改变移动策略。
- **一次推杆只按下一个方向。** 任一轴绝对值达到 0.50 时取主轴，力度变化和转到垂直于原方向的轴均不产生新按下。两轴绝对值都不超过 0.25 时立即松开，回中 48 ms 后可再次起推。各手柄独立判断。十字键只接管输出，不清空摇杆方向，也不打断回中判定。
- **快速反向不必停在中心。** 尚未回稳时，主轴绝对值达到 0.55 且方向与上次相反，立即释放旧方向，阻止它继续连发。连续采到反向且持续至少 32 ms 才按下新方向，当前主轴绝对值达到 0.75 时缩短到 16 ms。单次回弹只松开。中途回中、低于反向阈值或改变方向都从头计时。新方向使用独立的一次按下和完整的 400 ms 首次连发等待。
- **Xbox 手柄连接时只有宿主驱动方向导航。** 屏蔽 WebView 原生方向键（包括外接键盘方向键），避免系统映射抢先、跨轴或迟到引发第二次导航。系统键盘收起后，方向键可能只有数字键码，因此捕获阶段同时识别 `key`、`code` 和 `keyCode` 37–40。断开后恢复键盘导航。文本编辑保留光标移动，页面不得另做连发或去重。
- 返回按条目标识恢复焦点及滚动位置，条目消失先选原行邻项，再选相邻可用行。确认动作应作用于唯一可见高亮的实际焦点；全屏隐藏播放控件时允许无高亮。
- 导航栏、弹层和播放菜单各自限制焦点范围。关闭后恢复原位置。Web 页面和原生宿主不得重复消费同一次输入。
- **Xbox 的 B 只做应用内返回。** 先取消预览、收起当前层或回到上一级；到达根页面后不退出。手柄路由负责分发，系统返回事件只兜底拦截，不重复派发。离开应用交给 Xbox 系统键。
- **全屏播放反馈不参与焦点。** A 暂停后短暂展示中央暂停符号，左上角持续标识“已暂停”，恢复即撤销。缓冲、跳转使用独立文案，不打开控制栏、不挤压字幕。
- **播放控制按可见行导航。** 从上到下依次为返回、时间轴、操作按钮。上下跨行并跳过不可用的行。回到按钮行时优先恢复上次聚焦的可用按钮。左右只在本行移动或定位，按住跨行须重新按下才生效。
- **播放定位共用一个手势。** 全屏和控制栏时间轴的十字键、左摇杆左右短按 ±10 秒，播放页 LB/RB ±60 秒。以首次按下时的位置累加，最后松手 500 ms 后只提交一次，反向回到原点不提交。抽屉打开期间方向键由抽屉或已展开的选择器接管。
- **长按只推进预览。** 以按下时长而非重复事件数量计速。400 ms 后开始，1/2/3/4 秒换档；方向键每秒移动 10/30/90/180/300 秒，肩键 60/120/180/300/450 秒。松手冻结，左右短按微调 ±2 秒，肩键仍为 ±60 秒。A 确认，B 取消。前一次跳转未完成时只保留最新目标；进度只按实际播放位置上报，预览不写入续播。
- 进入文本编辑时保留光标和输入法行为。不可用、加载、空白或失败状态要提供明确的恢复目标。

## 页面规则

| 区域 | 布局与交互 |
| --- | --- |
| 首页 | 首屏保留可操作的媒体行。继续观看使用统一宽卡，优先宽图，只有竖版封面时裁切。未聚焦卡片只用暗色渐变 |
| 导航 | 顶栏当前页标记与焦点分开。海报网格左右只能在同行内移动，行首、行尾继续向外按保持原卡，不换行、不滚动、不进入顶栏。媒体库与收藏第一行向上回当前页签；搜索结果第一行向上回输入框。 |
| 媒体库和搜索 | 使用稳定海报网格。聚焦时海报、标题与元数据共用一块底板。排序、搜索范围和空状态不挤占主要内容 |
| 详情 | 信息和播放操作集中在一侧，另一侧保留单一背景区域。依次尝试 Backdrop、Thumb、Banner、Primary，无图时回到深色画布 |
| 播放 | 视频优先，顶部简要显示标题与状态，底部放紧凑控制条。片源、音轨、字幕和诊断按需展开，给字幕和焦点预留空间 |
| 登录与设置 | 表单、按钮和选择器使用共享样式。错误说明靠近相关控件，避免长文本截断和软键盘遮挡 |
