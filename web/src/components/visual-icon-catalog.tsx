"use client";

import { useMemo, useState } from "react";
import {
  AlarmClock,
  AlertCircle,
  AppWindow,
  Archive,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  AtSign,
  AudioWaveform,
  Award,
  BarChart3,
  Barcode,
  BatteryCharging,
  Bell,
  BellOff,
  Bookmark,
  Bot,
  Braces,
  Bug,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleDot,
  CircleUserRound,
  Clipboard,
  Clock,
  Cloud,
  CloudDownload,
  CloudUpload,
  Code2,
  Columns3,
  Compass,
  Copy,
  Cpu,
  CreditCard,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FastForward,
  File,
  FileSpreadsheet,
  FileText,
  Film,
  Filter,
  Fingerprint,
  Flag,
  Folder,
  FolderGit2,
  FolderOpen,
  Forward,
  GalleryHorizontalEnd,
  Gift,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  Globe,
  HardDrive,
  Headphones,
  Heart,
  HelpCircle,
  Home,
  IdCard,
  Image as ImageIcon,
  Inbox,
  Info,
  Kanban,
  KeyRound,
  Languages,
  LayoutDashboard,
  LayoutGrid,
  LineChart,
  List,
  ListChecks,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Mail,
  Map as MapIcon,
  MapPin,
  Maximize2,
  MemoryStick,
  Menu,
  MessageSquare,
  MessagesSquare,
  Mic,
  MicOff,
  Moon,
  Music,
  Navigation,
  Package,
  Palette,
  PanelLeft,
  PanelRight,
  PanelsTopLeft,
  Pause,
  Pencil,
  Phone,
  PieChart,
  Pin,
  Play,
  Plug,
  Plus,
  Podcast,
  Puzzle,
  QrCode,
  Receipt,
  Redo2,
  RefreshCw,
  Reply,
  Rewind,
  Route,
  ScanFace,
  ScanLine,
  Search,
  Send,
  Server,
  Settings,
  Share2,
  Shield,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Signal,
  SkipBack,
  SkipForward,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Store,
  Subtitles,
  Sun,
  Table,
  Tag,
  Terminal,
  Ticket,
  TicketPercent,
  Timer,
  ToggleRight,
  Trash2,
  TriangleAlert,
  Truck,
  Undo2,
  Unlock,
  User,
  UserCheck,
  UserPlus,
  Users,
  Video,
  Volume2,
  VolumeX,
  Wallet,
  Wand2,
  Webhook,
  Wifi,
  WifiOff,
  Workflow,
  Wrench,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";
import type { IconTone, IconWeight } from "@/lib/visual-assets";

type IconCategoryId =
  | "all"
  | "navigation"
  | "user"
  | "communication"
  | "media"
  | "files"
  | "commerce"
  | "status"
  | "layout"
  | "dev"
  | "misc";

type IconEntry = {
  name: string;
  zh: string;
  category: Exclude<IconCategoryId, "all">;
  keywords: string;
  Icon: LucideIcon;
};

const ICON_CATEGORIES: { id: IconCategoryId; zh: string; en: string }[] = [
  { id: "all", zh: "全部图标", en: "All Icons" },
  { id: "navigation", zh: "导航", en: "Navigation" },
  { id: "user", zh: "用户与权限", en: "User" },
  { id: "communication", zh: "通讯通知", en: "Communication" },
  { id: "media", zh: "音视频媒体", en: "Media" },
  { id: "files", zh: "文件与数据", en: "Files & Data" },
  { id: "commerce", zh: "交易与标签", en: "Commerce" },
  { id: "status", zh: "状态反馈", en: "Status" },
  { id: "layout", zh: "视图与布局", en: "View & Layout" },
  { id: "dev", zh: "开发与 AI", en: "Dev & AI" },
  { id: "misc", zh: "通用动作", en: "Misc & Actions" },
];

const ICON_CATALOG: IconEntry[] = [
  // Navigation
  { name: "Home", zh: "首页", category: "navigation", keywords: "home index", Icon: Home },
  { name: "Menu", zh: "菜单", category: "navigation", keywords: "menu hamburger", Icon: Menu },
  { name: "PanelLeft", zh: "侧边栏", category: "navigation", keywords: "sidebar panel", Icon: PanelLeft },
  { name: "ArrowLeft", zh: "返回", category: "navigation", keywords: "back arrow-left", Icon: ArrowLeft },
  { name: "ArrowRight", zh: "前进", category: "navigation", keywords: "forward arrow-right", Icon: ArrowRight },
  { name: "ChevronLeft", zh: "左折角", category: "navigation", keywords: "prev chevron-left", Icon: ChevronLeft },
  { name: "ChevronRight", zh: "右折角", category: "navigation", keywords: "next chevron-right", Icon: ChevronRight },
  { name: "ChevronUp", zh: "收起", category: "navigation", keywords: "up chevron-up", Icon: ChevronUp },
  { name: "ChevronDown", zh: "展开", category: "navigation", keywords: "down caret-down", Icon: ChevronDown },
  { name: "LayoutDashboard", zh: "仪表盘", category: "navigation", keywords: "dashboard overview", Icon: LayoutDashboard },
  { name: "Compass", zh: "探索", category: "navigation", keywords: "compass discover", Icon: Compass },
  { name: "Map", zh: "地图", category: "navigation", keywords: "map", Icon: MapIcon },
  { name: "MapPin", zh: "定位", category: "navigation", keywords: "location pin", Icon: MapPin },
  { name: "Navigation", zh: "导航", category: "navigation", keywords: "navigation cursor", Icon: Navigation },
  { name: "Route", zh: "路径", category: "navigation", keywords: "route flow", Icon: Route },
  { name: "ExternalLink", zh: "外链", category: "navigation", keywords: "external-link open-in-new", Icon: ExternalLink },
  { name: "LogIn", zh: "登录", category: "navigation", keywords: "login signin", Icon: LogIn },
  { name: "LogOut", zh: "退出", category: "navigation", keywords: "logout signout", Icon: LogOut },
  { name: "Search", zh: "搜索", category: "navigation", keywords: "search find", Icon: Search },

  // User
  { name: "User", zh: "用户", category: "user", keywords: "user profile account", Icon: User },
  { name: "Users", zh: "团队", category: "user", keywords: "users team group", Icon: Users },
  { name: "CircleUserRound", zh: "头像", category: "user", keywords: "avatar profile", Icon: CircleUserRound },
  { name: "Settings", zh: "设置", category: "user", keywords: "settings gear cog", Icon: Settings },
  { name: "SlidersHorizontal", zh: "偏好", category: "user", keywords: "preferences sliders", Icon: SlidersHorizontal },
  { name: "Shield", zh: "权限", category: "user", keywords: "permission shield", Icon: Shield },
  { name: "ShieldCheck", zh: "已认证", category: "user", keywords: "verified security", Icon: ShieldCheck },
  { name: "UserPlus", zh: "添加用户", category: "user", keywords: "user-plus invite", Icon: UserPlus },
  { name: "UserCheck", zh: "用户校验", category: "user", keywords: "user-check role", Icon: UserCheck },
  { name: "Lock", zh: "锁定", category: "user", keywords: "lock private", Icon: Lock },
  { name: "Unlock", zh: "解锁", category: "user", keywords: "unlock open", Icon: Unlock },
  { name: "KeyRound", zh: "密钥", category: "user", keywords: "key password token", Icon: KeyRound },
  { name: "Fingerprint", zh: "指纹", category: "user", keywords: "fingerprint auth", Icon: Fingerprint },
  { name: "ScanFace", zh: "人脸", category: "user", keywords: "face-id", Icon: ScanFace },
  { name: "IdCard", zh: "证件", category: "user", keywords: "id-card", Icon: IdCard },
  { name: "Award", zh: "徽章", category: "user", keywords: "badge medal", Icon: Award },

  // Communication
  { name: "MessageSquare", zh: "消息", category: "communication", keywords: "message chat", Icon: MessageSquare },
  { name: "MessagesSquare", zh: "评论讨论", category: "communication", keywords: "comment forum", Icon: MessagesSquare },
  { name: "Mail", zh: "邮件", category: "communication", keywords: "mail envelope", Icon: Mail },
  { name: "Inbox", zh: "收件箱", category: "communication", keywords: "inbox", Icon: Inbox },
  { name: "Send", zh: "发送", category: "communication", keywords: "send submit", Icon: Send },
  { name: "Reply", zh: "回复", category: "communication", keywords: "reply", Icon: Reply },
  { name: "Forward", zh: "转发", category: "communication", keywords: "forward", Icon: Forward },
  { name: "Bell", zh: "通知", category: "communication", keywords: "bell notification", Icon: Bell },
  { name: "BellOff", zh: "静音通知", category: "communication", keywords: "bell-off mute", Icon: BellOff },
  { name: "AtSign", zh: "提及", category: "communication", keywords: "mention at", Icon: AtSign },
  { name: "Phone", zh: "电话", category: "communication", keywords: "phone call", Icon: Phone },
  { name: "Video", zh: "视频", category: "communication", keywords: "video call", Icon: Video },
  { name: "Mic", zh: "麦克风", category: "communication", keywords: "microphone mic", Icon: Mic },
  { name: "MicOff", zh: "闭麦", category: "communication", keywords: "mic-off", Icon: MicOff },
  { name: "Volume2", zh: "音量", category: "communication", keywords: "speaker volume", Icon: Volume2 },
  { name: "VolumeX", zh: "静音", category: "communication", keywords: "mute silent", Icon: VolumeX },
  { name: "Headphones", zh: "支持帮助", category: "communication", keywords: "support help audio", Icon: Headphones },

  // Media
  { name: "Image", zh: "图片", category: "media", keywords: "image photo", Icon: ImageIcon },
  { name: "Camera", zh: "相机", category: "media", keywords: "camera snapshot", Icon: Camera },
  { name: "Film", zh: "影片", category: "media", keywords: "film video", Icon: Film },
  { name: "Play", zh: "播放", category: "media", keywords: "play run", Icon: Play },
  { name: "Pause", zh: "暂停", category: "media", keywords: "pause", Icon: Pause },
  { name: "Square", zh: "停止", category: "media", keywords: "stop", Icon: Square },
  { name: "SkipBack", zh: "上一曲", category: "media", keywords: "skip-back", Icon: SkipBack },
  { name: "SkipForward", zh: "下一曲", category: "media", keywords: "skip-forward", Icon: SkipForward },
  { name: "Rewind", zh: "快退", category: "media", keywords: "rewind", Icon: Rewind },
  { name: "FastForward", zh: "快进", category: "media", keywords: "fast-forward", Icon: FastForward },
  { name: "Subtitles", zh: "字幕", category: "media", keywords: "captions subtitles", Icon: Subtitles },
  { name: "Maximize2", zh: "全屏", category: "media", keywords: "fullscreen expand", Icon: Maximize2 },
  { name: "GalleryHorizontalEnd", zh: "画廊", category: "media", keywords: "gallery album carousel", Icon: GalleryHorizontalEnd },
  { name: "Music", zh: "音乐", category: "media", keywords: "music audio", Icon: Music },
  { name: "AudioWaveform", zh: "声波", category: "media", keywords: "waveform audio", Icon: AudioWaveform },
  { name: "Podcast", zh: "播客", category: "media", keywords: "podcast", Icon: Podcast },

  // Files & Data
  { name: "File", zh: "文件", category: "files", keywords: "file", Icon: File },
  { name: "FileText", zh: "文档", category: "files", keywords: "document markdown", Icon: FileText },
  { name: "Folder", zh: "文件夹", category: "files", keywords: "folder directory", Icon: Folder },
  { name: "FolderOpen", zh: "展开目录", category: "files", keywords: "folder-open", Icon: FolderOpen },
  { name: "Archive", zh: "归档", category: "files", keywords: "archive zip", Icon: Archive },
  { name: "Cloud", zh: "云端", category: "files", keywords: "cloud", Icon: Cloud },
  { name: "CloudUpload", zh: "上传", category: "files", keywords: "cloud-upload upload", Icon: CloudUpload },
  { name: "CloudDownload", zh: "下载", category: "files", keywords: "cloud-download download", Icon: CloudDownload },
  { name: "Database", zh: "数据库", category: "files", keywords: "database sqlite", Icon: Database },
  { name: "Server", zh: "服务器", category: "files", keywords: "server vps", Icon: Server },
  { name: "HardDrive", zh: "硬盘", category: "files", keywords: "hard-drive disk", Icon: HardDrive },
  { name: "Table", zh: "表格", category: "files", keywords: "table data", Icon: Table },
  { name: "FileSpreadsheet", zh: "电子表格", category: "files", keywords: "spreadsheet csv", Icon: FileSpreadsheet },
  { name: "BarChart3", zh: "柱状图", category: "files", keywords: "chart bar-chart analytics", Icon: BarChart3 },
  { name: "PieChart", zh: "饼图", category: "files", keywords: "pie-chart report", Icon: PieChart },
  { name: "LineChart", zh: "折线图", category: "files", keywords: "line-chart metrics", Icon: LineChart },
  { name: "Clipboard", zh: "剪贴板", category: "files", keywords: "clipboard paste", Icon: Clipboard },
  { name: "RefreshCw", zh: "同步刷新", category: "files", keywords: "sync refresh backup", Icon: RefreshCw },

  // Commerce
  { name: "ShoppingCart", zh: "购物车", category: "commerce", keywords: "cart shopping-cart", Icon: ShoppingCart },
  { name: "ShoppingBag", zh: "购物袋", category: "commerce", keywords: "bag shopping-bag", Icon: ShoppingBag },
  { name: "CreditCard", zh: "支付卡", category: "commerce", keywords: "payment credit-card", Icon: CreditCard },
  { name: "Wallet", zh: "钱包", category: "commerce", keywords: "wallet balance", Icon: Wallet },
  { name: "Receipt", zh: "账单发票", category: "commerce", keywords: "billing invoice receipt", Icon: Receipt },
  { name: "TicketPercent", zh: "优惠券", category: "commerce", keywords: "coupon discount", Icon: TicketPercent },
  { name: "Gift", zh: "礼物", category: "commerce", keywords: "gift reward", Icon: Gift },
  { name: "Tag", zh: "标签", category: "commerce", keywords: "tag label price-tag", Icon: Tag },
  { name: "Package", zh: "包裹订单", category: "commerce", keywords: "order package", Icon: Package },
  { name: "Truck", zh: "配送物流", category: "commerce", keywords: "truck delivery", Icon: Truck },
  { name: "Store", zh: "商店", category: "commerce", keywords: "store shop", Icon: Store },
  { name: "Heart", zh: "心愿喜欢", category: "commerce", keywords: "wishlist heart like", Icon: Heart },
  { name: "Star", zh: "星标评分", category: "commerce", keywords: "star rating review", Icon: Star },

  // Status
  { name: "Info", zh: "信息", category: "status", keywords: "info detail", Icon: Info },
  { name: "HelpCircle", zh: "帮助疑问", category: "status", keywords: "help question", Icon: HelpCircle },
  { name: "TriangleAlert", zh: "警告", category: "status", keywords: "warning alert-triangle", Icon: TriangleAlert },
  { name: "AlertCircle", zh: "异常", category: "status", keywords: "error alert-circle", Icon: AlertCircle },
  { name: "XCircle", zh: "失败", category: "status", keywords: "x-circle fail", Icon: XCircle },
  { name: "CheckCircle2", zh: "成功通过", category: "status", keywords: "success check-circle", Icon: CheckCircle2 },
  { name: "Loader2", zh: "加载中", category: "status", keywords: "loading spinner progress", Icon: Loader2 },
  { name: "Wifi", zh: "在线", category: "status", keywords: "online wifi", Icon: Wifi },
  { name: "WifiOff", zh: "离线", category: "status", keywords: "offline disconnect", Icon: WifiOff },
  { name: "BatteryCharging", zh: "电量", category: "status", keywords: "battery power", Icon: BatteryCharging },
  { name: "Signal", zh: "信号", category: "status", keywords: "signal", Icon: Signal },
  { name: "Bug", zh: "缺陷", category: "status", keywords: "bug issue", Icon: Bug },
  { name: "Wrench", zh: "工具维护", category: "status", keywords: "wrench tool fix", Icon: Wrench },
  { name: "Clock", zh: "历史时间", category: "status", keywords: "clock history", Icon: Clock },
  { name: "Calendar", zh: "日历", category: "status", keywords: "calendar date", Icon: Calendar },
  { name: "Timer", zh: "计时器", category: "status", keywords: "timer latency", Icon: Timer },
  { name: "AlarmClock", zh: "闹钟提醒", category: "status", keywords: "alarm", Icon: AlarmClock },

  // View / Layout
  { name: "LayoutGrid", zh: "网格视图", category: "layout", keywords: "grid card", Icon: LayoutGrid },
  { name: "List", zh: "列表视图", category: "layout", keywords: "list", Icon: List },
  { name: "Columns3", zh: "多栏布局", category: "layout", keywords: "columns layout", Icon: Columns3 },
  { name: "Kanban", zh: "看板", category: "layout", keywords: "kanban board", Icon: Kanban },
  { name: "PanelRight", zh: "右侧面板", category: "layout", keywords: "panel drawer", Icon: PanelRight },
  { name: "PanelsTopLeft", zh: "标签页", category: "layout", keywords: "tabs window", Icon: PanelsTopLeft },
  { name: "AppWindow", zh: "弹窗视窗", category: "layout", keywords: "modal dialog popover", Icon: AppWindow },
  { name: "Sliders", zh: "滑块调节", category: "layout", keywords: "slider range", Icon: Sliders },
  { name: "ToggleRight", zh: "开关", category: "layout", keywords: "toggle switch", Icon: ToggleRight },
  { name: "CheckSquare", zh: "复选框", category: "layout", keywords: "checkbox", Icon: CheckSquare },
  { name: "CircleDot", zh: "单选框", category: "layout", keywords: "radio", Icon: CircleDot },
  { name: "ListChecks", zh: "步骤进度", category: "layout", keywords: "stepper checklist", Icon: ListChecks },

  // Dev / AI
  { name: "Code2", zh: "代码", category: "dev", keywords: "code editor", Icon: Code2 },
  { name: "Terminal", zh: "终端", category: "dev", keywords: "terminal bash wsl", Icon: Terminal },
  { name: "Braces", zh: "API / JSON", category: "dev", keywords: "api json schema", Icon: Braces },
  { name: "Webhook", zh: "Webhook", category: "dev", keywords: "webhook", Icon: Webhook },
  { name: "Puzzle", zh: "插件", category: "dev", keywords: "plugin extension", Icon: Puzzle },
  { name: "Plug", zh: "集成连接", category: "dev", keywords: "integration connect", Icon: Plug },
  { name: "Workflow", zh: "工作流", category: "dev", keywords: "workflow pipeline", Icon: Workflow },
  { name: "Bot", zh: "智能体", category: "dev", keywords: "bot agent", Icon: Bot },
  { name: "Sparkles", zh: "AI 灵感", category: "dev", keywords: "sparkles ai prompt", Icon: Sparkles },
  { name: "Wand2", zh: "魔法棒", category: "dev", keywords: "magic-wand wish", Icon: Wand2 },
  { name: "Cpu", zh: "芯片算力", category: "dev", keywords: "chip cpu gpu", Icon: Cpu },
  { name: "MemoryStick", zh: "显存内存", category: "dev", keywords: "memory vram", Icon: MemoryStick },
  { name: "GitBranch", zh: "分支", category: "dev", keywords: "git-branch", Icon: GitBranch },
  { name: "GitMerge", zh: "合并", category: "dev", keywords: "merge", Icon: GitMerge },
  { name: "GitPullRequest", zh: "PR 评审", category: "dev", keywords: "pull-request pr", Icon: GitPullRequest },
  { name: "GitCommitHorizontal", zh: "提交", category: "dev", keywords: "commit", Icon: GitCommitHorizontal },
  { name: "FolderGit2", zh: "代码仓库", category: "dev", keywords: "repository repo", Icon: FolderGit2 },

  // Misc & Common UI Actions
  { name: "Plus", zh: "新增", category: "misc", keywords: "add plus create", Icon: Plus },
  { name: "Pencil", zh: "编辑", category: "misc", keywords: "edit write", Icon: Pencil },
  { name: "Trash2", zh: "删除", category: "misc", keywords: "delete remove", Icon: Trash2 },
  { name: "Copy", zh: "复制", category: "misc", keywords: "copy duplicate", Icon: Copy },
  { name: "Check", zh: "确认", category: "misc", keywords: "check ok save", Icon: Check },
  { name: "Undo2", zh: "撤销", category: "misc", keywords: "undo", Icon: Undo2 },
  { name: "Redo2", zh: "重做", category: "misc", keywords: "redo", Icon: Redo2 },
  { name: "Filter", zh: "筛选", category: "misc", keywords: "filter", Icon: Filter },
  { name: "ArrowUpDown", zh: "排序", category: "misc", keywords: "sort order", Icon: ArrowUpDown },
  { name: "Flag", zh: "标记", category: "misc", keywords: "flag report", Icon: Flag },
  { name: "Bookmark", zh: "收藏", category: "misc", keywords: "bookmark save", Icon: Bookmark },
  { name: "Pin", zh: "置顶", category: "misc", keywords: "pin", Icon: Pin },
  { name: "Share2", zh: "分享", category: "misc", keywords: "share", Icon: Share2 },
  { name: "Eye", zh: "可见", category: "misc", keywords: "eye visibility show", Icon: Eye },
  { name: "EyeOff", zh: "隐藏", category: "misc", keywords: "eye-off hidden", Icon: EyeOff },
  { name: "QrCode", zh: "二维码", category: "misc", keywords: "qr-code", Icon: QrCode },
  { name: "Barcode", zh: "条形码", category: "misc", keywords: "barcode", Icon: Barcode },
  { name: "ScanLine", zh: "扫描", category: "misc", keywords: "scanner", Icon: ScanLine },
  { name: "Ticket", zh: "票券", category: "misc", keywords: "ticket seat", Icon: Ticket },
  { name: "Globe", zh: "全球", category: "misc", keywords: "globe web", Icon: Globe },
  { name: "Languages", zh: "语言", category: "misc", keywords: "language i18n", Icon: Languages },
  { name: "Sun", zh: "浅色主题", category: "misc", keywords: "theme light sun", Icon: Sun },
  { name: "Moon", zh: "暗色主题", category: "misc", keywords: "theme dark moon", Icon: Moon },
  { name: "Palette", zh: "调色盘", category: "misc", keywords: "palette visual", Icon: Palette },
];

export const TOTAL_ICON_COUNT = ICON_CATALOG.length;

export function VisualIconCatalog({
  iconWeight,
  iconTone,
  onChangeWeight,
  onChangeTone,
}: {
  iconWeight: IconWeight;
  iconTone: IconTone;
  onChangeWeight: (weight: IconWeight) => void;
  onChangeTone: (tone: IconTone) => void;
}) {
  const { t, locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [category, setCategory] = useState<IconCategoryId>("all");
  const [query, setQuery] = useState("");
  const [copiedName, setCopiedName] = useState("");

  const strokeWidth = iconWeight === "thin" ? 1.4 : iconWeight === "bold" ? 2.15 : 1.75;

  const visibleIcons = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ICON_CATALOG.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.zh.includes(q) ||
        item.keywords.toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  async function copyIconSnippet(name: string) {
    playSfx("tick");
    const snippet = `<${name} size={16} strokeWidth={${strokeWidth}} />`;
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedName(name);
      toast.success(zh ? `已复制 ${snippet}` : `Copied ${snippet}`);
      window.setTimeout(() => setCopiedName((cur) => (cur === name ? "" : cur)), 1600);
    } catch {
      toast.error(t("复制失败"));
    }
  }

  return (
    <section className="visual-icons-section" aria-label={t("全站 UI 图标与线条系统")}>
      <div className="visual-icon-controls">
        <div className="visual-icon-control-group">
          <span className="visual-slot-label">{t("全站图标线宽")}</span>
          <div className="visual-segmented">
            {([
              { id: "thin" as const, zh: "纤细 1.4", en: "Thin 1.4" },
              { id: "regular" as const, zh: "标准 1.75", en: "Regular 1.75" },
              { id: "bold" as const, zh: "清晰 2.15", en: "Bold 2.15" },
            ]).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`visual-seg-btn${iconWeight === opt.id ? " is-active" : ""}`}
                onClick={() => onChangeWeight(opt.id)}
              >
                {zh ? opt.zh : opt.en}
              </button>
            ))}
          </div>
        </div>

        <div className="visual-icon-control-group">
          <span className="visual-slot-label">{t("全站图标风格")}</span>
          <div className="visual-segmented">
            {([
              { id: "neutral" as const, zh: "冷静线条", en: "Crisp Line" },
              { id: "ember" as const, zh: "暖橙点睛", en: "Ember Accent" },
              { id: "duotone" as const, zh: "柔和双色", en: "Soft Duotone" },
            ]).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`visual-seg-btn${iconTone === opt.id ? " is-active" : ""}`}
                onClick={() => onChangeTone(opt.id)}
              >
                {zh ? opt.zh : opt.en}
              </button>
            ))}
          </div>
        </div>

        <label className="search-field visual-icon-search">
          <Search size={14} />
          <input
            type="search"
            aria-label={t("搜索 UI 图标")}
            placeholder={zh ? `搜索 ${ICON_CATALOG.length} 枚图标（如 terminal / database / sparkles）` : `Search ${ICON_CATALOG.length} icons...`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>

      <div className="visual-filter-bar" role="tablist" aria-label={t("图标分类")}>
        {ICON_CATEGORIES.map((cat) => {
          const count = cat.id === "all"
            ? ICON_CATALOG.length
            : ICON_CATALOG.filter((i) => i.category === cat.id).length;
          return (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={category === cat.id}
              className={`visual-filter-pill${category === cat.id ? " is-active" : ""}`}
              onClick={() => setCategory(cat.id)}
            >
              {zh ? cat.zh : cat.en} ({count})
            </button>
          );
        })}
      </div>

      {visibleIcons.length === 0 ? (
        <div className="visual-empty-state">
          <Search size={22} />
          <p>{t("没有匹配的图标，换个关键词试试。")}</p>
        </div>
      ) : (
        <div className="visual-icon-grid">
          {visibleIcons.map(({ name, zh: zhName, Icon }) => {
            const isCopied = copiedName === name;
            return (
              <button
                key={name}
                type="button"
                className={`visual-icon-tile${isCopied ? " is-copied" : ""}`}
                onClick={() => void copyIconSnippet(name)}
                title={zh ? `点击复制 <${name} />` : `Click to copy <${name} />`}
              >
                <span className="visual-icon-glyph">
                  <Icon size={21} strokeWidth={strokeWidth} aria-hidden="true" />
                </span>
                <strong className="visual-icon-name">{name}</strong>
                <span className="visual-icon-zh">{isCopied ? t("已复制") : zhName}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
