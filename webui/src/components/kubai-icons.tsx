"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ComponentRef,
} from "react";
import {
  Activity as ActivityRaw,
  Archive as ArchiveRaw,
  ArrowDown as ArrowDownRaw,
  ArrowDownLeft as ArrowDownLeftRaw,
  ArrowLeft as ArrowLeftRaw,
  ArrowRight as ArrowRightRaw,
  ArrowUp as ArrowUpRaw,
  ArrowUpDown as ArrowUpDownRaw,
  ArrowUpRight as ArrowUpRightRaw,
  Bell as BellRaw,
  BellRing as BellRingRaw,
  Blocks as BlocksRaw,
  BookMarked as BookMarkedRaw,
  BookOpen as BookOpenRaw,
  Bot as BotRaw,
  Brain as BrainRaw,
  Calendar as CalendarRaw,
  CalendarClock as CalendarClockRaw,
  CalendarDays as CalendarDaysRaw,
  ChartBar as ChartBarRaw,
  Check as CheckRaw,
  ChevronDown as ChevronDownRaw,
  ChevronLeft as ChevronLeftRaw,
  ChevronRight as ChevronRightRaw,
  ChevronUp as ChevronUpRaw,
  Circle as CircleRaw,
  CircleAlert as CircleAlertRaw,
  CircleArrowUp as CircleArrowUpRaw,
  CircleCheck as CircleCheckRaw,
  CircleDashed as CircleDashedRaw,
  CircleDot as CircleDotRaw,
  CirclePlus as CirclePlusRaw,
  CircleStop as CircleStopRaw,
  CircleX as CircleXRaw,
  Clipboard as ClipboardRaw,
  ClipboardCheck as ClipboardCheckRaw,
  ClipboardList as ClipboardListRaw,
  Clock as ClockRaw,
  Cloud as CloudRaw,
  Code as CodeRaw,
  Compass as CompassRaw,
  Copy as CopyRaw,
  CornerDownRight as CornerDownRightRaw,
  CornerUpLeft as CornerUpLeftRaw,
  Cpu as CpuRaw,
  Database as DatabaseRaw,
  Dot as DotRaw,
  Download as DownloadRaw,
  ExternalLink as ExternalLinkRaw,
  Eye as EyeRaw,
  EyeOff as EyeOffRaw,
  File as FileRaw,
  FileArchive as FileArchiveRaw,
  FileCode as FileCodeRaw,
  FilePlus as FilePlusRaw,
  FileText as FileTextRaw,
  Fingerprint as FingerprintRaw,
  Flask as FlaskRaw,
  Folder as FolderRaw,
  FolderOpen as FolderOpenRaw,
  FolderPlus as FolderPlusRaw,
  FolderSearch as FolderSearchRaw,
  FolderUp as FolderUpRaw,
  Gauge as GaugeRaw,
  GitBranch as GitBranchRaw,
  GitCommit as GitCommitRaw,
  GitMerge as GitMergeRaw,
  Globe as GlobeRaw,
  GripVertical as GripVerticalRaw,
  Hand as HandRaw,
  HardDrive as HardDriveRaw,
  Hash as HashRaw,
  History as HistoryRaw,
  Home as HomeRaw,
  Image as ImageRaw,
  Inbox as InboxRaw,
  KeyRound as KeyRoundRaw,
  Languages as LanguagesRaw,
  Layers as LayersRaw,
  Library as LibraryRaw,
  Lightbulb as LightbulbRaw,
  Link2 as Link2Raw,
  ListChecks as ListChecksRaw,
  ListTodo as ListTodoRaw,
  ListX as ListXRaw,
  LoaderCircle as LoaderCircleRaw,
  LogOut as LogOutRaw,
  Mail as MailRaw,
  MapPin as MapPinRaw,
  Maximize as MaximizeRaw,
  MemoryStick as MemoryStickRaw,
  Menu as MenuRaw,
  MessageCircleQuestion as MessageCircleQuestionRaw,
  MessageSquare as MessageSquareRaw,
  MessageSquarePlus as MessageSquarePlusRaw,
  MessageSquareText as MessageSquareTextRaw,
  MessagesSquare as MessagesSquareRaw,
  Mic as MicRaw,
  Minimize as MinimizeRaw,
  Monitor as MonitorRaw,
  MoreHorizontal as MoreHorizontalRaw,
  Network as NetworkRaw,
  Newspaper as NewspaperRaw,
  Orbit as OrbitRaw,
  Package as PackageRaw,
  PanelLeftClose as PanelLeftCloseRaw,
  PanelLeftOpen as PanelLeftOpenRaw,
  PanelRight as PanelRightRaw,
  PanelRightClose as PanelRightCloseRaw,
  PanelRightOpen as PanelRightOpenRaw,
  Paperclip as PaperclipRaw,
  Pencil as PencilRaw,
  PencilLine as PencilLineRaw,
  Pin as PinRaw,
  PinOff as PinOffRaw,
  Play as PlayRaw,
  Plug as PlugRaw,
  Plus as PlusRaw,
  Puzzle as PuzzleRaw,
  Quote as QuoteRaw,
  Radiation as RadiationRaw,
  Repeat as RepeatRaw,
  RotateCcw as RotateCcwRaw,
  RotateCw as RotateCwRaw,
  Satellite as SatelliteRaw,
  Save as SaveRaw,
  Search as SearchRaw,
  Send as SendRaw,
  Server as ServerRaw,
  Settings as SettingsRaw,
  ShieldAlert as ShieldAlertRaw,
  ShieldCheck as ShieldCheckRaw,
  Sliders as SlidersRaw,
  Sparkles as SparklesRaw,
  Square as SquareRaw,
  SquarePen as SquarePenRaw,
  SquareTerminal as SquareTerminalRaw,
  Star as StarRaw,
  StepBack as StepBackRaw,
  StepForward as StepForwardRaw,
  Store as StoreRaw,
  Sun as SunRaw,
  Tag as TagRaw,
  Telescope as TelescopeRaw,
  Terminal as TerminalRaw,
  Trash as TrashRaw,
  TriangleAlert as TriangleAlertRaw,
  Type as TypeRaw,
  Undo2 as Undo2Raw,
  Upload as UploadRaw,
  User as UserRaw,
  UserRound as UserRoundRaw,
  Wrench as WrenchRaw,
  X as XRaw,
  Zap as ZapRaw,
  ZoomIn as ZoomInRaw,
  ZoomOut as ZoomOutRaw
} from "kubai-icons-react/line";

type IconProps = ComponentPropsWithoutRef<typeof ChevronDownRaw>;
type IconRef = ComponentRef<typeof ChevronDownRaw>;
type LineIcon = typeof ChevronDownRaw;

const controlSelector = [
  "button", "a[href]", "summary", "[data-kubai-trigger]",
  '[role="button"]', '[role="link"]', '[role="tab"]', '[role="menuitem"]', '[role="switch"]',
].join(",");

/** Play Kubai's native motion once when the owning control is activated. */
function wrap(Icon: LineIcon, displayName: string) {
  const C = forwardRef<IconRef, IconProps>(function WrappedIcon({ variant, trigger, ...props }, ref) {
    const svgRef = useRef<IconRef>(null);
    useImperativeHandle(ref, () => svgRef.current!, []);
    const [playing, setPlaying] = useState(false);

    useEffect(() => {
      const svg = svgRef.current;
      if (!svg || trigger === "none") return;
      const control = svg.closest(controlSelector) ?? svg;
      let frame = 0;
      function play(event: Event) {
        if (control.closest(':disabled, [aria-disabled="true"], [data-disabled=""]')) return;
        if (event.target instanceof Element && event.target.closest(controlSelector) !== control && control !== svg) return;
        // A rising edge starts Kubai's animation. Release it next frame so
        // looping icons stop after one cycle and the next click can replay.
        setPlaying(true);
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => setPlaying(false));
      }
      control.addEventListener("click", play);
      return () => {
        control.removeEventListener("click", play);
        cancelAnimationFrame(frame);
      };
    }, [trigger]);

    return (
      <Icon
        {...props}
        ref={svgRef}
        variant={variant ?? "fill"}
        trigger="none"
        hover={playing}
      />
    );
  });
  C.displayName = displayName;
  return C as typeof Icon;
}

export type { KubaiIconComponent, KubaiIconComponent as LucideIcon } from "kubai-icons-react/line";

export const Activity = wrap(ActivityRaw, "Activity");
export const Archive = wrap(ArchiveRaw, "Archive");
export const ArrowDown = wrap(ArrowDownRaw, "ArrowDown");
export const ArrowDownLeft = wrap(ArrowDownLeftRaw, "ArrowDownLeft");
export const ArrowLeft = wrap(ArrowLeftRaw, "ArrowLeft");
export const ArrowRight = wrap(ArrowRightRaw, "ArrowRight");
export const ArrowUp = wrap(ArrowUpRaw, "ArrowUp");
export const ArrowUpDown = wrap(ArrowUpDownRaw, "ArrowUpDown");
export const ArrowUpRight = wrap(ArrowUpRightRaw, "ArrowUpRight");
export const Bell = wrap(BellRaw, "Bell");
export const BellRing = wrap(BellRingRaw, "BellRing");
export const Blocks = wrap(BlocksRaw, "Blocks");
export const BookMarked = wrap(BookMarkedRaw, "BookMarked");
export const BookOpen = wrap(BookOpenRaw, "BookOpen");
export const Bot = wrap(BotRaw, "Bot");
export const Brain = wrap(BrainRaw, "Brain");
export const Calendar = wrap(CalendarRaw, "Calendar");
export const CalendarClock = wrap(CalendarClockRaw, "CalendarClock");
export const CalendarDays = wrap(CalendarDaysRaw, "CalendarDays");
export const ChartBar = wrap(ChartBarRaw, "ChartBar");
export const Check = wrap(CheckRaw, "Check");
export const ChevronDown = wrap(ChevronDownRaw, "ChevronDown");
export const ChevronLeft = wrap(ChevronLeftRaw, "ChevronLeft");
export const ChevronRight = wrap(ChevronRightRaw, "ChevronRight");
export const ChevronUp = wrap(ChevronUpRaw, "ChevronUp");
export const Circle = wrap(CircleRaw, "Circle");
export const CircleAlert = wrap(CircleAlertRaw, "CircleAlert");
export const CircleArrowUp = wrap(CircleArrowUpRaw, "CircleArrowUp");
export const CircleCheck = wrap(CircleCheckRaw, "CircleCheck");
export const CircleDashed = wrap(CircleDashedRaw, "CircleDashed");
export const CircleDot = wrap(CircleDotRaw, "CircleDot");
export const CirclePlus = wrap(CirclePlusRaw, "CirclePlus");
export const CircleStop = wrap(CircleStopRaw, "CircleStop");
export const CircleX = wrap(CircleXRaw, "CircleX");
export const Clipboard = wrap(ClipboardRaw, "Clipboard");
export const ClipboardCheck = wrap(ClipboardCheckRaw, "ClipboardCheck");
export const ClipboardList = wrap(ClipboardListRaw, "ClipboardList");
export const Clock = wrap(ClockRaw, "Clock");
export const Cloud = wrap(CloudRaw, "Cloud");
export const Code = wrap(CodeRaw, "Code");
export const Compass = wrap(CompassRaw, "Compass");
export const Copy = wrap(CopyRaw, "Copy");
export const CornerDownRight = wrap(CornerDownRightRaw, "CornerDownRight");
export const CornerUpLeft = wrap(CornerUpLeftRaw, "CornerUpLeft");
export const Cpu = wrap(CpuRaw, "Cpu");
export const Database = wrap(DatabaseRaw, "Database");
export const Dot = wrap(DotRaw, "Dot");
export const Download = wrap(DownloadRaw, "Download");
export const ExternalLink = wrap(ExternalLinkRaw, "ExternalLink");
export const Eye = wrap(EyeRaw, "Eye");
export const EyeOff = wrap(EyeOffRaw, "EyeOff");
export const File = wrap(FileRaw, "File");
export const FileArchive = wrap(FileArchiveRaw, "FileArchive");
export const FileCode = wrap(FileCodeRaw, "FileCode");
export const FilePlus = wrap(FilePlusRaw, "FilePlus");
export const FileText = wrap(FileTextRaw, "FileText");
export const Fingerprint = wrap(FingerprintRaw, "Fingerprint");
export const Flask = wrap(FlaskRaw, "Flask");
export const Folder = wrap(FolderRaw, "Folder");
export const FolderOpen = wrap(FolderOpenRaw, "FolderOpen");
export const FolderPlus = wrap(FolderPlusRaw, "FolderPlus");
export const FolderSearch = wrap(FolderSearchRaw, "FolderSearch");
export const FolderUp = wrap(FolderUpRaw, "FolderUp");
export const Gauge = wrap(GaugeRaw, "Gauge");
export const GitBranch = wrap(GitBranchRaw, "GitBranch");
export const GitCommit = wrap(GitCommitRaw, "GitCommit");
export const GitMerge = wrap(GitMergeRaw, "GitMerge");
export const Globe = wrap(GlobeRaw, "Globe");
export const GripVertical = wrap(GripVerticalRaw, "GripVertical");
export const Hand = wrap(HandRaw, "Hand");
export const HardDrive = wrap(HardDriveRaw, "HardDrive");
export const Hash = wrap(HashRaw, "Hash");
export const History = wrap(HistoryRaw, "History");
export const Home = wrap(HomeRaw, "Home");
export const Image = wrap(ImageRaw, "Image");
export const Inbox = wrap(InboxRaw, "Inbox");
export const KeyRound = wrap(KeyRoundRaw, "KeyRound");
export const Languages = wrap(LanguagesRaw, "Languages");
export const Layers = wrap(LayersRaw, "Layers");
export const Library = wrap(LibraryRaw, "Library");
export const Lightbulb = wrap(LightbulbRaw, "Lightbulb");
export const Link2 = wrap(Link2Raw, "Link2");
export const ListChecks = wrap(ListChecksRaw, "ListChecks");
export const ListTodo = wrap(ListTodoRaw, "ListTodo");
export const ListX = wrap(ListXRaw, "ListX");
export const LoaderCircle = wrap(LoaderCircleRaw, "LoaderCircle");
export const LogOut = wrap(LogOutRaw, "LogOut");
export const Mail = wrap(MailRaw, "Mail");
export const MapPin = wrap(MapPinRaw, "MapPin");
export const Maximize = wrap(MaximizeRaw, "Maximize");
export const MemoryStick = wrap(MemoryStickRaw, "MemoryStick");
export const Menu = wrap(MenuRaw, "Menu");
export const MessageCircleQuestion = wrap(MessageCircleQuestionRaw, "MessageCircleQuestion");
export const MessageSquare = wrap(MessageSquareRaw, "MessageSquare");
export const MessageSquarePlus = wrap(MessageSquarePlusRaw, "MessageSquarePlus");
export const MessageSquareText = wrap(MessageSquareTextRaw, "MessageSquareText");
export const MessagesSquare = wrap(MessagesSquareRaw, "MessagesSquare");
export const Mic = wrap(MicRaw, "Mic");
export const Minimize = wrap(MinimizeRaw, "Minimize");
export const Monitor = wrap(MonitorRaw, "Monitor");
export const MoreHorizontal = wrap(MoreHorizontalRaw, "MoreHorizontal");
export const Network = wrap(NetworkRaw, "Network");
export const Newspaper = wrap(NewspaperRaw, "Newspaper");
export const Orbit = wrap(OrbitRaw, "Orbit");
export const Package = wrap(PackageRaw, "Package");
export const PanelLeftClose = wrap(PanelLeftCloseRaw, "PanelLeftClose");
export const PanelLeftOpen = wrap(PanelLeftOpenRaw, "PanelLeftOpen");
export const PanelRight = wrap(PanelRightRaw, "PanelRight");
export const PanelRightClose = wrap(PanelRightCloseRaw, "PanelRightClose");
export const PanelRightOpen = wrap(PanelRightOpenRaw, "PanelRightOpen");
export const Paperclip = wrap(PaperclipRaw, "Paperclip");
export const Pencil = wrap(PencilRaw, "Pencil");
export const PencilLine = wrap(PencilLineRaw, "PencilLine");
export const Pin = wrap(PinRaw, "Pin");
export const PinOff = wrap(PinOffRaw, "PinOff");
export const Play = wrap(PlayRaw, "Play");
export const Plug = wrap(PlugRaw, "Plug");
export const Plus = wrap(PlusRaw, "Plus");
export const Puzzle = wrap(PuzzleRaw, "Puzzle");
export const Quote = wrap(QuoteRaw, "Quote");
export const Radiation = wrap(RadiationRaw, "Radiation");
export const Repeat = wrap(RepeatRaw, "Repeat");
export const RotateCcw = wrap(RotateCcwRaw, "RotateCcw");
export const RotateCw = wrap(RotateCwRaw, "RotateCw");
export const Satellite = wrap(SatelliteRaw, "Satellite");
export const Save = wrap(SaveRaw, "Save");
export const Search = wrap(SearchRaw, "Search");
export const Send = wrap(SendRaw, "Send");
export const Server = wrap(ServerRaw, "Server");
export const Settings = wrap(SettingsRaw, "Settings");
export const ShieldAlert = wrap(ShieldAlertRaw, "ShieldAlert");
export const ShieldCheck = wrap(ShieldCheckRaw, "ShieldCheck");
export const Sliders = wrap(SlidersRaw, "Sliders");
export const Sparkles = wrap(SparklesRaw, "Sparkles");
export const Square = wrap(SquareRaw, "Square");
export const SquarePen = wrap(SquarePenRaw, "SquarePen");
export const SquareTerminal = wrap(SquareTerminalRaw, "SquareTerminal");
export const Star = wrap(StarRaw, "Star");
export const StepBack = wrap(StepBackRaw, "StepBack");
export const StepForward = wrap(StepForwardRaw, "StepForward");
export const Store = wrap(StoreRaw, "Store");
export const Sun = wrap(SunRaw, "Sun");
export const Tag = wrap(TagRaw, "Tag");
export const Telescope = wrap(TelescopeRaw, "Telescope");
export const Terminal = wrap(TerminalRaw, "Terminal");
export const Trash = wrap(TrashRaw, "Trash");
export const TriangleAlert = wrap(TriangleAlertRaw, "TriangleAlert");
export const Type = wrap(TypeRaw, "Type");
export const Undo2 = wrap(Undo2Raw, "Undo2");
export const Upload = wrap(UploadRaw, "Upload");
export const User = wrap(UserRaw, "User");
export const UserRound = wrap(UserRoundRaw, "UserRound");
export const Wrench = wrap(WrenchRaw, "Wrench");
export const X = wrap(XRaw, "X");
export const Zap = wrap(ZapRaw, "Zap");
export const ZoomIn = wrap(ZoomInRaw, "ZoomIn");
export const ZoomOut = wrap(ZoomOutRaw, "ZoomOut");
export const AlertCircle = wrap(CircleAlertRaw, "AlertCircle");
export const AlertTriangle = wrap(TriangleAlertRaw, "AlertTriangle");
export const ArrowDownUp = wrap(ArrowUpDownRaw, "ArrowDownUp");
export const ArrowUpCircle = wrap(CircleArrowUpRaw, "ArrowUpCircle");
export const BarChart3 = wrap(ChartBarRaw, "BarChart3");
export const BrainCircuit = wrap(BrainRaw, "BrainCircuit");
export const BrainIcon = wrap(BrainRaw, "BrainIcon");
export const CheckCircle = wrap(CircleCheckRaw, "CheckCircle");
export const CheckCircle2 = wrap(CircleCheckRaw, "CheckCircle2");
export const CheckCircleIcon = wrap(CircleCheckRaw, "CheckCircleIcon");
export const ChevronDownIcon = wrap(ChevronDownRaw, "ChevronDownIcon");
export const CircleIcon = wrap(CircleRaw, "CircleIcon");
export const ClockIcon = wrap(ClockRaw, "ClockIcon");
export const Code2 = wrap(CodeRaw, "Code2");
export const DotIcon = wrap(DotRaw, "DotIcon");
export const Edit = wrap(PencilRaw, "Edit");
export const Ellipsis = wrap(MoreHorizontalRaw, "Ellipsis");
export const FileCode2 = wrap(FileCodeRaw, "FileCode2");
export const FileIcon = wrap(FileRaw, "FileIcon");
export const FilePenLine = wrap(PencilLineRaw, "FilePenLine");
export const FlaskConical = wrap(FlaskRaw, "FlaskConical");
export const GitCommitHorizontal = wrap(GitCommitRaw, "GitCommitHorizontal");
export const Globe2 = wrap(GlobeRaw, "Globe2");
export const ImageIcon = wrap(ImageRaw, "ImageIcon");
export const Loader2 = wrap(LoaderCircleRaw, "Loader2");
export const Maximize2 = wrap(MaximizeRaw, "Maximize2");
export const Minimize2 = wrap(MinimizeRaw, "Minimize2");
export const MonitorCog = wrap(MonitorRaw, "MonitorCog");
export const PackageOpen = wrap(PackageRaw, "PackageOpen");
export const PackagePlus = wrap(FilePlusRaw, "PackagePlus");
export const PlusCircle = wrap(CirclePlusRaw, "PlusCircle");
export const RefreshCw = wrap(RotateCwRaw, "RefreshCw");
export const Repeat2 = wrap(RepeatRaw, "Repeat2");
export const SlidersHorizontal = wrap(SlidersRaw, "SlidersHorizontal");
export const StopCircleIcon = wrap(CircleStopRaw, "StopCircleIcon");
export const Trash2 = wrap(TrashRaw, "Trash2");
export const WrenchIcon = wrap(WrenchRaw, "WrenchIcon");
export const XCircle = wrap(CircleXRaw, "XCircle");
export const XCircleIcon = wrap(CircleXRaw, "XCircleIcon");
export const XIcon = wrap(XRaw, "XIcon");
