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
    defaultState: "collapsed_or_summoned"
    invocation: "left_source_guide"
    peekWidth: "0px or 72px after platform validation"
    expandedWidth: "248px"
    extendedSources: "More / Source Hub"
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
- 柔紫色 `#8B7CF6` 用于播放、确认、进度和短导航指示。中等强调主题允许一个主播放或续播按钮使用纯色填充。普通选中态、设置滑块和海报焦点保持中性。
- 仅当背景有真实海报、剧照或视频可供采样时使用局部模糊。普通卡片文字用暗色渐变保护。背景缺失或合成成本过高时使用不透明或半透明的深色表面。
- 浏览页以电视安全区和清晰的文字层级为准。设计尺寸是布局起点，窄窗口与系统缩放下仍需保证关键信息可见。

## 焦点与导航

焦点表示下一步操作的对象，选中态表示已经生效的选择。两者必须能同时辨认。优先用亮度、底色和轻微缩放突出焦点，必要时使用高可见度边缘。普通卡片不用发光外框。减少动态效果时仍能看清焦点。

- 上下换行尽量保持横向位置，左右移动按当前行顺序。滚动后焦点完整可见，放大不挤动相邻内容。
- 导航栏、弹层和播放菜单各自限制焦点范围。关闭后恢复原位置。Web 页面和原生宿主不得重复消费同一次输入。
- 进入文本编辑时保留光标和输入法行为。不可用、加载、空白或失败状态要提供明确的恢复目标。

## 页面规则

| 区域 | 布局与交互 |
| --- | --- |
| 首页 | 首屏保留可操作的媒体行。继续观看使用统一宽卡，优先宽图，只有竖版封面时裁切。未聚焦卡片只用暗色渐变 |
| 导航 | 左侧来源导航保持安静。当前页面标记与焦点分开，关闭时回到内容区 |
| 媒体库和搜索 | 使用稳定海报网格。聚焦时海报、标题与元数据共用一块底板。排序、搜索范围和空状态不挤占主要内容 |
| 详情 | 信息和播放操作集中在一侧，另一侧保留单一背景区域。依次尝试 Backdrop、Thumb、Banner、Primary，无图时回到深色画布 |
| 播放 | 视频优先，顶部简要显示标题与状态，底部放紧凑控制条。片源、音轨、字幕和诊断按需展开，给字幕和焦点预留空间 |
| 登录与设置 | 表单、按钮和选择器使用共享样式。错误说明靠近相关控件，避免长文本截断和软键盘遮挡 |
