// The one place panel code is loaded late (AGENTS.md rule 27): every lazy screen, dialog and part is declared here once,
// and the first screen imports it from here, never the module itself: biome.json names each file below and fails a
// static import of one from App, main, shell/, inbox/ or chat/ (a new entry adds its file there). The language chunks
// (i18n/messages.ts) and the marks (data/models.ts) are the two loaded elsewhere.
import { lazy } from "react";
import { addPack } from "./i18n/index.ts";
import type { Pack } from "./i18n/messages.ts";

/** A screen whose strings come in packs (i18n/messages.ts) opens once they are here, so it never shows a bare key. */
function withPacks<T>(packs: Pack[], load: () => Promise<T>): () => Promise<T> {
  return () => Promise.all([load(), ...packs.map((pack) => addPack(pack))]).then(([module]) => module);
}

export function listenApxFiles(): () => void {
  let active = true;
  let stop: (() => void) | undefined;
  void import("./surfaces/openedFiles.ts").then((m) => {
    if (active) stop = m.listenApxFiles();
  });
  return () => {
    active = false;
    stop?.();
  };
}

/** Native sign-in handling stays out of the browser's first load. */
export function listenAccountReturn(openAccount: () => void): () => void {
  let active = true;
  let stop: (() => void) | undefined;
  if (window.apxDesktop?.takeAccountReturn)
    void import("./data/account.ts").then((m) => {
      if (active) stop = m.listenAccountReturn(openAccount);
    });
  return () => {
    active = false;
    stop?.();
  };
}

// Windows of their own and the setup screens: the main window never loads them.
export const QuickChat = lazy(() => import("./quick/QuickChat.tsx").then((m) => ({ default: m.QuickChat })));
export const BrowserPanel = lazy(() => import("./panel/BrowserPanel.tsx").then((m) => ({ default: m.BrowserPanel })));
export const Wizard = lazy(() => import("./setup/Wizard.tsx").then((m) => ({ default: m.Wizard })));
export const PairScreen = lazy(() => import("./setup/PairScreen.tsx").then((m) => ({ default: m.PairScreen })));
export const ConnectScreen = lazy(() =>
  import("./setup/ConnectScreen.tsx").then((m) => ({ default: m.ConnectScreen })),
);
export const AboutScreen = lazy(() => import("./setup/AboutScreen.tsx").then((m) => ({ default: m.AboutScreen })));
export const ArtifactWindow = lazy(() =>
  import("./apps/ArtifactWindow.tsx").then((m) => ({ default: m.ArtifactWindow })),
);
export const OAuthReturn = lazy(
  withPacks(["resources", "cloudAccount"], () =>
    import("./resources/OAuthReturn.tsx").then((m) => ({ default: m.OAuthReturn })),
  ),
);

export const WaitingMarks = lazy(() => import("./chat/WaitingMarks.tsx").then((m) => ({ default: m.WaitingMarks })));
export const ContextChips = lazy(() =>
  import("./chat/composer/ContextChips.tsx").then((m) => ({ default: m.ContextChips })),
);
export const AttachChips = lazy(() =>
  import("./chat/composer/AttachChips.tsx").then((m) => ({ default: m.AttachChips })),
);
export const OneAgentNotice = lazy(
  withPacks(["oneAgent"], () => import("./oneagent/OneAgentNotice.tsx").then((m) => ({ default: m.OneAgentNotice }))),
);
export const HatChip = lazy(
  withPacks(["team"], () => import("./chat/HatChip.tsx").then((m) => ({ default: m.HatChip }))),
);
// A hat as it is drawn, on its own and on an agent's head: only a project with one agent has any.
export const HatMark = lazy(() => import("./common/Hats.tsx").then((m) => ({ default: m.HatMark })));
export const WornHat = lazy(() => import("./common/Hats.tsx").then((m) => ({ default: m.WornHat })));
export const RoomPill = lazy(() => import("./chat/RoomPill.tsx").then((m) => ({ default: m.RoomPill })));
export const StartedBy = lazy(() => import("./common/StartedBy.tsx").then((m) => ({ default: m.StartedBy })));
export const EngineModelRequest = lazy(() =>
  import("./chat/EngineModelRequest.tsx").then((m) => ({ default: m.EngineModelRequest })),
);
export const loadThreadMenu = () => import("./inbox/threadActions.tsx").then((m) => m.threadMenu);
export const preloadSplitChats = () => import("./shell/SplitTools.tsx");
export function closeChatBeside(id: string) {
  void preloadSplitChats().then((m) => m.closeSplitChat(id));
}
export function openChatBeside(id: string) {
  void preloadSplitChats().then((m) => m.openSplitChat(id));
}

// The composer's microphone while it records: what it hears and for how long.
export const SlashList = lazy(() => import("./chat/composer/SlashList.tsx").then((m) => ({ default: m.SlashList })));
export const MicWave = lazy(() => import("./chat/composer/MicWave.tsx").then((m) => ({ default: m.MicWave })));

// Screens and dialogs loaded when first opened: the chat is what the panel opens on.
export const AppScreen = lazy(() => import("./apps/AppScreen.tsx").then((m) => ({ default: m.AppScreen })));
export const ChannelScreen = lazy(
  withPacks(["resources", "account"], () =>
    import("./channels/ChannelScreen.tsx").then((m) => ({ default: m.ChannelScreen })),
  ),
);
export const ChannelsScreen = lazy(() =>
  import("./channels/ChannelsScreen.tsx").then((m) => ({ default: m.ChannelsScreen })),
);
export const ChannelDialogs = lazy(
  withPacks(["resources"], () =>
    import("./channels/account/AccountDialog.tsx").then((m) => ({ default: m.ChannelDialogs })),
  ),
);
export const DiscoverySection = lazy(
  withPacks(["discovery"], () =>
    import("./config/DiscoverySection.tsx").then((m) => ({ default: m.DiscoverySection })),
  ),
);
export const CarSection = lazy(
  withPacks(["car"], () => import("./car/CarSection.tsx").then((m) => ({ default: m.CarSection }))),
);
// The trip card over the tasks list: loaded with the car's strings, only once a list is shown.
export const CarTripCard = lazy(
  withPacks(["car"], () => import("./car/TripCard.tsx").then((m) => ({ default: m.CarTripCard }))),
);
export const ConfigModal = lazy(
  withPacks(["team", "cloudAccount", "publicCopies", "telemetrySettings", "car"], () =>
    import("./config/ConfigModal.tsx").then((m) => ({ default: m.ConfigModal })),
  ),
);
export const McpPeek = lazy(
  withPacks(["resources"], () => import("./resources/McpPeek.tsx").then((m) => ({ default: m.McpPeek }))),
);
export const TaskChat = lazy(
  withPacks(["taskPanel"], () => import("./tasks/TaskChat.tsx").then((m) => ({ default: m.TaskChat }))),
);
export const FromTask = lazy(() => import("./tasks/FromTask.tsx").then((m) => ({ default: m.FromTask })));
export const TaskBlank = lazy(() => import("./tasks/FromTask.tsx").then((m) => ({ default: m.TaskBlank })));
export const TaskPeek = lazy(() => import("./tasks/TaskPeek.tsx").then((m) => ({ default: m.TaskPeek })));
// Shown on hover or click over the first screen, loaded when first needed: the super-agent's card, what fills a chat's
// context, a side question, a channel account's header, and the tooltips that replace native titles.
export const SuperAgentCard = lazy(() =>
  import("./shell/SuperAgentCard.tsx").then((m) => ({ default: m.SuperAgentCard })),
);
export const ContextCard = lazy(() =>
  import("./chat/composer/ContextCard.tsx").then((m) => ({ default: m.ContextCard })),
);
export const AsidePanel = lazy(() => import("./chat/composer/AsidePanel.tsx").then((m) => ({ default: m.AsidePanel })));
export const AccountHeader = lazy(() =>
  import("./inbox/AccountHeader.tsx").then((m) => ({ default: m.AccountHeader })),
);
// An account's own list: who each one is to the owner, who answers them and what is set for them.
export const AccountLine = lazy(() => import("./inbox/AccountLine.tsx").then((m) => ({ default: m.AccountLine })));
export const TitleTooltips = lazy(() =>
  import("./common/TitleTooltips.tsx").then((m) => ({ default: m.TitleTooltips })),
);
// The top bar's server list, once it opens.
export const ServerList = lazy(() => import("./shell/ServerList.tsx").then((m) => ({ default: m.ServerList })));
// The messages in line for the agent's next turn, above the composer while there are any.
export const QueueTray = lazy(() => import("./chat/composer/QueueTray.tsx").then((m) => ({ default: m.QueueTray })));
// Editing one of the owner's messages to send it again, and the question before later messages go.
export const RewindConfirm = lazy(() => import("./chat/RewindParts.tsx").then((m) => ({ default: m.RewindConfirm })));
export const RewindEditor = lazy(() => import("./chat/RewindParts.tsx").then((m) => ({ default: m.RewindEditor })));
// A message link's right-click menu, or an app link's button.
export const MessageLink = lazy(() => import("./chat/LinkMenu.tsx").then((m) => ({ default: m.MessageLink })));
// Parts only some messages carry, and the way to the task from a chat that helped on it.
export const AgentTurn = lazy(() => import("./chat/AgentTurn.tsx").then((m) => ({ default: m.AgentTurn })));
export const NoticePart = lazy(() => import("./chat/parts/NoticePart.tsx").then((m) => ({ default: m.NoticePart })));
export const InlineView = lazy(() => import("./chat/InlineView.tsx").then((m) => ({ default: m.InlineView })));
export const ChangesPart = lazy(() => import("./chat/parts/ChangesPart.tsx").then((m) => ({ default: m.ChangesPart })));
export const SkillsPart = lazy(
  withPacks(["resources"], () => import("./chat/parts/SkillsPart.tsx").then((m) => ({ default: m.SkillsPart }))),
);
export const ImageGenerationPreview = lazy(() =>
  import("./chat/parts/ImageGenerationPreview.tsx").then((m) => ({ default: m.ImageGenerationPreview })),
);
export const TaskOfChat = lazy(
  withPacks(["taskPanel"], () => import("./chat/TaskHeader.tsx").then((m) => ({ default: m.TaskOfChat }))),
);
export const FolderChip = lazy(() => import("./chat/composer/FolderChip.tsx").then((m) => ({ default: m.FolderChip })));
export const PlusMenu = lazy(
  withPacks(["team"], () => import("./chat/composer/PlusMenu.tsx").then((m) => ({ default: m.PlusMenu }))),
);
export const AttentionList = lazy(() =>
  import("./shell/AttentionList.tsx").then((m) => ({ default: m.AttentionList })),
);
// The column beside the chat, loaded when a panel first opens.
export const SidePanel = lazy(() => import("./panel/SidePanel.tsx").then((m) => ({ default: m.SidePanel })));
// The Inbox filter's popover body (tabs, lists and the view picker), loaded when it first opens.
export const InboxFilterBody = lazy(() =>
  import("./inbox/InboxFilterBody.tsx").then((m) => ({ default: m.InboxFilterBody })),
);
// The chips of what the Inbox is narrowed to, loaded once something narrows it.
export const FilterChips = lazy(() => import("./inbox/FilterChips.tsx").then((m) => ({ default: m.FilterChips })));
export const ChannelBundle = lazy(() =>
  import("./inbox/ChannelBundle.tsx").then((m) => ({ default: m.ChannelBundle })),
);
// The Inbox's Calls row, once there is a call.
export const CallBundle = lazy(() => import("./inbox/CallBundle.tsx").then((m) => ({ default: m.CallBundle })));
// The call buttons (top bar, the super-agent's chat, a call's chat) show once calls can run here; the card that places
// and holds a call, with its audio, once one is pressed.
export const CallButton = lazy(() => import("./shell/CallButton.tsx").then((m) => ({ default: m.CallButton })));
export const CallAgain = lazy(() => import("./shell/CallButton.tsx").then((m) => ({ default: m.CallAgain })));
export const CallCard = lazy(
  withPacks(["call"], () => import("./call/CallCard.tsx").then((m) => ({ default: m.CallCard }))),
);
// A call going on on the phone or in another window, with its hang up; or, where the owner turned it on, this computer
// listening for the voice's name. A call's header says when it came by voice.
export const CallCompanion = lazy(
  withPacks(["call"], () => import("./call/CallCompanion.tsx").then((m) => ({ default: m.CallCompanion }))),
);
export const CallVoiceTag = lazy(
  withPacks(["call"], () => import("./call/CallVoiceTag.tsx").then((m) => ({ default: m.CallVoiceTag }))),
);
export const SubthreadPart = lazy(() =>
  import("./chat/parts/SubthreadPart.tsx").then((m) => ({ default: m.SubthreadPart })),
);
export const StepTasks = lazy(() => import("./chat/AnswerTasks.tsx").then((m) => ({ default: m.StepTasks })));
export const TaskLink = lazy(() => import("./chat/AnswerTasks.tsx").then((m) => ({ default: m.TaskLink })));
export const TaskChatFace = lazy(() => import("./chat/AnswerTasks.tsx").then((m) => ({ default: m.TaskChatFace })));
export const PassedWords = lazy(() => import("./chat/AnswerTasks.tsx").then((m) => ({ default: m.PassedWords })));
export const WorkflowPart = lazy(() =>
  import("./chat/parts/WorkflowPart.tsx").then((m) => ({ default: m.WorkflowPart })),
);
export const MessageRail = lazy(() => import("./chat/MessageRail.tsx").then((m) => ({ default: m.MessageRail })));
export const QuestionBanner = lazy(() =>
  import("./chat/QuestionBanner.tsx").then((m) => ({ default: m.QuestionBanner })),
);
export const OlderMessages = lazy(() => import("./chat/OlderMessages.tsx").then((m) => ({ default: m.OlderMessages })));
export const AgentEvent = lazy(() => import("./chat/AgentEvent.tsx").then((m) => ({ default: m.AgentEvent })));
export const TaskDescription = lazy(() =>
  import("./chat/TaskDescription.tsx").then((m) => ({ default: m.TaskDescription })),
);
export const OpenElsewhere = lazy(() =>
  import("./engines/OpenElsewhere.tsx").then((m) => ({ default: m.OpenElsewhere })),
);
export const EngineSessions = lazy(() =>
  import("./engines/EngineSessions.tsx").then((m) => ({ default: m.EngineSessions })),
);
export const ProjectScreen = lazy(
  withPacks(["team", "resources"], () =>
    import("./project/ProjectScreen.tsx").then((m) => ({ default: m.ProjectScreen })),
  ),
);
export const MarketplaceScreen = lazy(
  withPacks(["resources", "hats"], () =>
    import("./marketplace/MarketplaceScreen.tsx").then((m) => ({ default: m.MarketplaceScreen })),
  ),
);
export const ResourcesScreen = lazy(
  withPacks(["resources"], () => import("./project/ResourcesScreen.tsx").then((m) => ({ default: m.ResourcesScreen }))),
);
export const SignInCard = lazy(() => import("./chat/parts/SignInCard.tsx").then((m) => ({ default: m.SignInCard })));
export const EnterTabCard = lazy(() =>
  import("./chat/parts/EnterTabCard.tsx").then((m) => ({ default: m.EnterTabCard })),
);
export const PublicCopyInput = lazy(() =>
  import("./surfaces/PublicCopyInput.tsx").then((m) => ({ default: m.PublicCopyInput })),
);
export const PublicCopyDialog = lazy(
  withPacks(["publicCopies", "cloudAccount"], () =>
    import("./surfaces/PublicCopyDialog.tsx").then((m) => ({ default: m.PublicCopyDialog })),
  ),
);
export const InstallArtifactDialog = lazy(() =>
  import("./surfaces/ArtifactDialogs.tsx").then((m) => ({ default: m.ArtifactDialogs })),
);
export const InstallExtensionDialog = lazy(
  withPacks(["resources"], () =>
    import("./resources/InstallExtension.tsx").then((m) => ({ default: m.InstallExtensionDialog })),
  ),
);
export const LiveLayer = lazy(() => import("./surfaces/LiveLayer.tsx").then((m) => ({ default: m.LiveLayer })));
export const WelcomeV2 = lazy(() => import("./shell/WelcomeV2.tsx").then((m) => ({ default: m.WelcomeV2 })));
export const CornerCards = lazy(() => import("./shell/CornerCards.tsx").then((m) => ({ default: m.CornerCards })));
export const CommandPalette = lazy(() =>
  import("./shell/CommandPalette.tsx").then((m) => ({ default: m.CommandPalette })),
);
export const NewChatPicker = lazy(() =>
  import("./inbox/NewChatPicker.tsx").then((m) => ({ default: m.NewChatPicker })),
);
export const PicksBar = lazy(() => import("./inbox/PicksBar.tsx").then((m) => ({ default: m.PicksBar })));
export const ThreadDialogs = lazy(() =>
  import("./inbox/ThreadDialogs.tsx").then((m) => ({ default: m.ThreadDialogs })),
);
export const WidgetChatHost = lazy(() =>
  import("./surfaces/WidgetChat.tsx").then((m) => ({ default: m.WidgetChatHost })),
);
export const PhoneDialog = lazy(() => import("./shell/PhoneDialog.tsx").then((m) => ({ default: m.PhoneDialog })));
export const AgentsScreen = lazy(
  withPacks(["team", "card"], () => import("./agents/AgentsScreen.tsx").then((m) => ({ default: m.AgentsScreen }))),
);
export const HatsScreen = lazy(
  withPacks(["hats", "team"], () => import("./hats/HatsScreen.tsx").then((m) => ({ default: m.HatsScreen }))),
);
export const TasksScreen = lazy(
  withPacks(["taskPanel"], () => import("./tasks/TasksScreen.tsx").then((m) => ({ default: m.TasksScreen }))),
);
// The Inbox's Tasks tab, and the task picked there.
const inboxTasks = withPacks(["taskPanel"], () => import("./tasks/InboxTasks.tsx"));
export const InboxTasks = lazy(() => inboxTasks().then((m) => ({ default: m.InboxTasks })));
export const InboxTask = lazy(() => inboxTasks().then((m) => ({ default: m.InboxTask })));
export const FilesScreen = lazy(() => import("./files/FilesScreen.tsx").then((m) => ({ default: m.FilesScreen })));
export const MemoryScreen = lazy(() => import("./memory/MemoryScreen.tsx").then((m) => ({ default: m.MemoryScreen })));
export const ComputersScreen = lazy(() =>
  import("./computers/ComputersScreen.tsx").then((m) => ({ default: m.ComputersScreen })),
);
export const UsageDialog = lazy(() => import("./shell/UsagePanels.tsx").then((m) => ({ default: m.UsageDialog })));
export const UsageSummary = lazy(() => import("./shell/UsagePanels.tsx").then((m) => ({ default: m.UsageSummary })));
export const RunningIndicator = lazy(() =>
  import("./shell/RunningIndicator.tsx").then((m) => ({ default: m.RunningIndicator })),
);
// The memory gauge shows a number only after its first read: loading it after the first screen moves nothing shown.
export const EngineUsageButton = lazy(() => import("./shell/EngineUsageButton.tsx"));
export const UsageButton = lazy(() => import("./shell/UsageButton.tsx").then((m) => ({ default: m.UsageButton })));

// The sidebar's extras: not needed for the first paint.
export const ProjectsNav = lazy(() => import("./shell/ProjectsNav.tsx").then((m) => ({ default: m.ProjectsNav })));
export const ExternalSessionsNav = lazy(() =>
  import("./shell/ExternalSessionsNav.tsx").then((m) => ({ default: m.ExternalSessionsNav })),
);
export const ChannelsNav = lazy(() => import("./shell/ChannelsNav.tsx").then((m) => ({ default: m.ChannelsNav })));
export const QuickAccess = lazy(() => import("./shell/QuickAccess.tsx").then((m) => ({ default: m.QuickAccess })));
export const AppsDock = lazy(() => import("./shell/AppsDock.tsx").then((m) => ({ default: m.AppsDock })));
export const DesktopInstallNotice = lazy(() =>
  import("./shell/DesktopInstallNotice.tsx").then((m) => ({ default: m.DesktopInstallNotice })),
);

// The notices over the page with the full sidebar: none on most screens.
export const NoticeStrip = lazy(() => import("./shell/NoticeStrip.tsx").then((m) => ({ default: m.NoticeStrip })));

// An agent's card, over whatever page it is opened from.
export const AgentCard = lazy(
  withPacks(["team", "hats", "card", "account"], () =>
    import("./agent/AgentCard.tsx").then((m) => ({ default: m.AgentCard })),
  ),
);

// Project dialogs, opened rarely.
export const NewProjectDialog = lazy(() =>
  import("./shell/NewProjectDialog.tsx").then((m) => ({ default: m.NewProjectDialog })),
);
export const UnregisterProjectDialog = lazy(() =>
  import("./shell/UnregisterProjectDialog.tsx").then((m) => ({ default: m.UnregisterProjectDialog })),
);
export const ProjectSettings = lazy(
  withPacks(["team"], () => import("./project/ProjectSettings.tsx").then((m) => ({ default: m.ProjectSettings }))),
);

export const JobList = lazy(() => import("./shell/JobList.tsx").then((m) => ({ default: m.JobList })));

export const CoreBehind = lazy(() => import("./shell/CoreBehind.tsx").then((m) => ({ default: m.CoreBehind })));
export const UpdateDialog = lazy(() => import("./shell/UpdateDialog.tsx").then((m) => ({ default: m.UpdateDialog })));
export const WhatsNewDialog = lazy(() =>
  import("./shell/WhatsNewDialog.tsx").then((m) => ({ default: m.WhatsNewDialog })),
);

// The side panel's tabs load when first opened, not with the chat.
export const ChatFiles = lazy(() => import("./panel/ChatFiles.tsx").then((m) => ({ default: m.ChatFiles })));
export const UsagePanel = lazy(() => import("./panel/UsagePanel.tsx").then((m) => ({ default: m.UsagePanel })));
export const ChangesPanel = lazy(() => import("./panel/ChangesPanel.tsx").then((m) => ({ default: m.ChangesPanel })));
export const AgentsPanel = lazy(() => import("./panel/AgentsPanel.tsx").then((m) => ({ default: m.AgentsPanel })));
export const ProcessesPanel = lazy(() =>
  import("./panel/ProcessesPanel.tsx").then((m) => ({ default: m.ProcessesPanel })),
);
export const TerminalPanel = lazy(() =>
  import("./panel/TerminalPanel.tsx").then((m) => ({ default: m.TerminalPanel })),
);
export const WidgetPanel = lazy(() => import("./panel/WidgetPanel.tsx").then((m) => ({ default: m.WidgetPanel })));
export const DocumentPanel = lazy(() =>
  import("./panel/DocumentPanel.tsx").then((m) => ({ default: m.DocumentPanel })),
);
export const ComputerPanel = lazy(() =>
  import("./panel/ComputerPanel.tsx").then((m) => ({ default: m.ComputerPanel })),
);

// xterm.js loads with the first terminal opened, not with the panel.
export const TerminalView = lazy(() => import("./panel/TerminalView.tsx"));

// Computer use shows only in the desktop app; a contact's chat brings the channel's conversation and card.
export const ScreenLive = lazy(() => import("./chat/ScreenLive.tsx").then((m) => ({ default: m.ScreenLive })));
export const ComputerNotice = lazy(() =>
  import("./computers/ComputerNotice.tsx").then((m) => ({ default: m.ComputerNotice })),
);
export const ComputerProgress = lazy(() =>
  import("./computers/ComputerProgress.tsx").then((m) => ({ default: m.ComputerProgress })),
);
export const ContactChat = lazy(() => import("./channels/ContactChat.tsx").then((m) => ({ default: m.ContactChat })));
// One of the owner's posts with everyone's comments and each one's reply.
export const PostChat = lazy(() => import("./channels/PostChat.tsx").then((m) => ({ default: m.PostChat })));
// A saved contact with no chat yet, picked in their account's Inbox list, and those contacts' rows under its chats.
export const ContactPick = lazy(() => import("./channels/ContactChat.tsx").then((m) => ({ default: m.ContactPick })));
export const AccountContacts = lazy(() =>
  import("./inbox/AccountContacts.tsx").then((m) => ({ default: m.AccountContacts })),
);
export const FailedAnswer = lazy(() =>
  import("./channels/FailedAnswer.tsx").then((m) => ({ default: m.FailedAnswer })),
);
export const RoomPanel = lazy(() => import("./channels/RoomPanel.tsx").then((m) => ({ default: m.RoomPanel })));
export const ChannelFace = lazy(() => import("./inbox/ChannelFace.tsx").then((m) => ({ default: m.ChannelFace })));

// Message parts load with the first message that has one, not with the chat.
export const SurfacePart = lazy(() => import("./chat/parts/SurfacePart.tsx").then((m) => ({ default: m.SurfacePart })));
// A browser card shows only in a chat whose agent used a browser.
export const BrowserPart = lazy(() => import("./chat/parts/BrowserPart.tsx").then((m) => ({ default: m.BrowserPart })));
export const TaskPart = lazy(() => import("./chat/parts/TaskPart.tsx").then((m) => ({ default: m.TaskPart })));
export const ReactionChoices = lazy(() => import("./chat/parts/ReactionChoices.tsx"));
export const ReactionGuide = lazy(() => import("./chat/parts/ReactionGuide.tsx"));
export const ChoicesPart = lazy(() => import("./chat/parts/ChoicesPart.tsx").then((m) => ({ default: m.ChoicesPart })));
export const ConnectPart = lazy(
  withPacks(["resources"], () => import("./chat/parts/ConnectPart.tsx").then((m) => ({ default: m.ConnectPart }))),
);
export const MediaGroup = lazy(() => import("./chat/parts/MediaGroup.tsx"));
export const InputPart = lazy(() => import("./chat/parts/InputPart.tsx").then((m) => ({ default: m.InputPart })));

export const AudioPlayer = lazy(() => import("./chat/parts/AudioPart.tsx").then((m) => ({ default: m.AudioPart })));

export const ContinuationNotice = lazy(() =>
  import("./chat/parts/ContinuationNotice.tsx").then((m) => ({ default: m.ContinuationNotice })),
);
// A delegated session: a limit notice's actions, its banner's "Make it my session", the way back from the owner's.
export const DelegationActions = lazy(() =>
  import("./chat/parts/DelegationActions.tsx").then((m) => ({ default: m.DelegationActions })),
);
export const GoOn = lazy(() => import("./chat/parts/GoOn.tsx").then((m) => ({ default: m.GoOn })));

// A file from the chat opened inside APX (a PDF, text).
export const FileViewer = lazy(() => import("./chat/parts/FileViewer.tsx").then((m) => ({ default: m.FileViewer })));

export const DocumentActions = lazy(() =>
  import("./panel/DocumentActions.tsx").then((m) => ({ default: m.DocumentActions })),
);

// The run button and its terminal load the first time a chat shows a shell block.
export const RunnableCode = lazy(() => import("./chat/RunnableCode.tsx").then((m) => ({ default: m.RunnableCode })));
// Any other code block's frame (copy, expand, an HTML page's preview) loads the first time a chat shows one; the
// Mermaid renderer, much larger, only when a block is a diagram.
export const CodeBlock = lazy(() => import("./chat/CodeBlock.tsx").then((m) => ({ default: m.CodeBlock })));
export const MermaidDiagram = lazy(() =>
  import("./chat/MermaidDiagram.tsx").then((m) => ({ default: m.MermaidDiagram })),
);
export const CardSignatureEditor = lazy(() =>
  import("./config/EmailSignatures.tsx").then((m) => ({ default: m.EmailSignatures })),
);
export const EmailCard = lazy(() => import("./chat/EmailCard.tsx").then((m) => ({ default: m.EmailCard })));
// A received mail's formatted body loads the first time an Email account's chat shows one.
export const ReceivedMail = lazy(() =>
  import("./channels/ReceivedMail.tsx").then((m) => ({ default: m.ReceivedMail })),
);
export const ReceivedDialog = lazy(() =>
  import("./chat/ReceivedDialog.tsx").then((m) => ({ default: m.ReceivedDialog })),
);

// A model picker's list shows only once it opens (the composer has a picker).
export const MoveSection = lazy(() => import("./config/MoveSection.tsx").then((m) => ({ default: m.MoveSection })));
export const ModelList = lazy(() => import("./config/models/ModelList.tsx").then((m) => ({ default: m.ModelList })));
export const ModelChoiceMenu = lazy(() =>
  import("./config/models/ModelChoiceMenu.tsx").then((m) => ({ default: m.ModelChoiceMenu })),
);

// The editor and its languages load when the first text file opens.
export const CodeView = lazy(() => import("./project/files/CodeView.tsx").then((m) => ({ default: m.CodeView })));

// Flows: the list first, then a flow's runs and the editor (with the canvas library) only when opened.
export const FlowsScreen = lazy(() => import("./flows/FlowsScreen.tsx"));
export const RoutinesScreen = lazy(() =>
  import("./routines/RoutinesScreen.tsx").then((m) => ({ default: m.RoutinesScreen })),
);
// A routine's runs as one chat, opened from the Inbox's routines.
export const InboxRoutines = lazy(() =>
  import("./inbox/InboxRoutines.tsx").then((m) => ({ default: m.InboxRoutines })),
);
export const RoutineChat = lazy(() => import("./routines/RoutineChat.tsx").then((m) => ({ default: m.RoutineChat })));
export const FlowDetail = lazy(() => import("./flows/FlowDetail.tsx").then((m) => ({ default: m.FlowDetail })));
export const FlowEditor = lazy(
  withPacks(["resources"], () => import("./flows/FlowEditor.tsx").then((m) => ({ default: m.FlowEditor }))),
);
// A project's tables, on the Flows screen's Tables.
export const TablesView = lazy(() => import("./flows/TablesView.tsx").then((m) => ({ default: m.TablesView })));
// A Flow an agent made or changed: its card in the chat draws it with the canvas library.
export const FlowCard = lazy(() => import("./flows/FlowCard.tsx").then((m) => ({ default: m.FlowCard })));
// Its drawing opened large, to look at each step.
export const FlowViewer = lazy(() => import("./flows/FlowViewer.tsx").then((m) => ({ default: m.FlowViewer })));

// The searchable picker (base-ui's combobox) loads after the first paint: the inbox's new-chat button has one.
export const SearchSelect = lazy(() =>
  import("./common/pickers/SearchSelect.tsx").then((m) => ({ default: m.SearchSelect })),
);

// "New agent" from the new-chat picker opens the same dialog as a team's.
export const NewAgentDialog = lazy(
  withPacks(["team"], () => import("./project/team/AgentDialogs.tsx").then((m) => ({ default: m.NewAgentDialog }))),
);

// "New group" from the new-chat picker: two to five agents in one chat (D-218).
export const NewGroupDialog = lazy(() =>
  import("./groups/NewGroupDialog.tsx").then((m) => ({ default: m.NewGroupDialog })),
);
// A group chat's members under its name, who is answering, and its first screen.
export const GroupPart = lazy(() => import("./groups/GroupPart.tsx").then((m) => ({ default: m.GroupPart })));

export const QrSvg = lazy(() => import("./common/QrSvg.tsx").then((m) => ({ default: m.QrSvg })));

export const MoveAgentDialog = lazy(
  withPacks(["team"], () => import("./project/team/MoveAgentDialog.tsx").then((m) => ({ default: m.MoveAgentDialog }))),
);

// Plain modules loaded on first use.
export const loadOsNotices = () => import("./shell/osNotices.ts");
export const loadMedia = () => import("./data/mediaLoader.ts");
export const loadSpeech = () => import("./data/prepareSpeech.ts");
export const loadSounds = () => import("./shell/sounds.ts");
export const loadVoiceMeter = () => import("./chat/composer/voiceMeter.ts");
