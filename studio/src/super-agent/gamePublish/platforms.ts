/**
 * Publish targets for the game "Publish" wizard.
 *
 * Each target is the list of steps the user goes through. A step is one of:
 *  - guide (default): the user does it in the platform's official console, then says it is done;
 *  - pick / fields: the user chooses or types something the next step uses;
 *  - package: OpenDesign builds a real package in the browser and the user downloads it;
 *  - link: the real OpenDesign game link (published with the toolbar Share capability).
 * Nothing here claims a platform result the wizard cannot see: result copy records what the
 * user said they did. What needs a local service or backend is listed in gamePublishAdapter.ts.
 *
 * All copy is an English source key translated through `t()` (game-publish-ui.json).
 */
import type { GamePackageTarget } from './gamePackage';
import { GAME_PUBLISH_DEV_TOOLS, type GamePublishDevToolId } from './devTools';
import { PLAYABLE_NETWORKS, playableNetwork, type PlayableNetwork, type PlayableNetworkId } from './playableNetworks';
import type { WechatStepKey } from './wechatClient';
import type { platformIcons } from '../../../../packages/design-system/platform-icons.js';

export type GamePublishPlatformId = 'wechat' | 'douyin-minigame' | 'qq' | 'taptap' | 'xiaohongshu' | 'douyin' | 'itch' | 'telegram' | 'playable-ad';

export interface GamePublishField {
  label: string;
  placeholder?: string;
}

export interface GamePublishStep {
  kind?: 'guide' | 'package' | 'link';
  /** Short name of the step. */
  short: string;
  title: string;
  /** Why the user does this step (or what the package is for). */
  why: string;
  /** Numbered sub-steps, also shown in the chat card. */
  todo: string[];
  fields?: GamePublishField[];
  /** Options the user chooses personally (never preselected). */
  pick?: string[];
  /** Package built for a `package` step. */
  packageTarget?: GamePackageTarget;
  links?: Array<{ label: string; href: string }>;
  cta: string;
}

export interface GamePublishPlatform {
  id: GamePublishPlatformId;
  group: 'China' | 'Global' | 'Ads';
  name: string;
  /** Short effort summary shown on the platform tile. */
  effort: string;
  badge: string;
  /** Platform artwork from the design system (packages/design-system/platform-icons.js); otherwise the badge is shown. */
  icon?: keyof typeof platformIcons;
  /** Local developer tool the user confirms before the steps (see devTools.ts). */
  devTool?: GamePublishDevToolId;
  steps: GamePublishStep[];
  /** What the user did, in their words. */
  resultTitle: string;
  resultDetail: string;
  resultAction?: string;
  resultHref?: string;
}

/** Game platforms shown in the platform tiles, in order. Playable ads are shown as one tile per network (PLAYABLE_NETWORKS). */
export const ENABLED_PUBLISH_PLATFORMS: readonly GamePublishPlatformId[] = ['wechat', 'douyin-minigame', 'qq', 'taptap', 'xiaohongshu', 'douyin', 'itch', 'telegram'];

const WECHAT_CONSOLE = { label: 'Open WeChat console', href: 'https://mp.weixin.qq.com/' };
const DOUYIN_CONSOLE = { label: 'Open Douyin developer console', href: 'https://developer.open-douyin.com/console' };
const QQ_CONSOLE = { label: 'Open QQ console', href: 'https://q.qq.com/' };
/**
 * TapTap (China) H5 games. Requirements from the official docs (checked 2026-11-30):
 *  - store art: https://developer.taptap.cn/docs/store/release/publish/material/
 *  - H5 zip layout and upload: `taptap-cli upload-h5-package` (https://developer.taptap.cn/v3/cli/command-reference/);
 *    the zip root must hold exactly one game folder with index.html directly inside it.
 *  - developer verification: https://developer.taptap.cn/minigameapidoc/quick-start/guide/registration-login/
 *  - review and launch: https://developer.taptap.cn/minigameapidoc/quick-start/guide/game-publish/version/
 * Uploading with the user's TapTap account (taptap-cli or an OpenAPI) needs the user's own login on a local or
 * backend service: see gamePublishAdapter.ts. The panel builds the files and guides the console steps.
 */
const TAPTAP_CONSOLE = { label: 'Open TapTap developer center', href: 'https://developer.taptap.cn/' };
const TAPTAP_MATERIAL_DOCS = { label: 'TapTap store art rules', href: 'https://developer.taptap.cn/docs/store/release/publish/material/' };
const TAPTAP_CLI_DOCS = { label: 'TapTap CLI docs', href: 'https://developer.taptap.cn/v3/cli/' };

export const GAME_PUBLISH_PLATFORMS: readonly GamePublishPlatform[] = [
  {
    id: 'wechat',
    group: 'China',
    name: 'WeChat Mini Game',
    effort: 'The Agent guides you step by step · port, preview and upload here',
    badge: '微',
    icon: 'wechat-minigame',
    devTool: 'wechat-devtools',
    // Guided by the Agent in the conversation (skills/openmotion-game/references/wechat-minigame-port.md);
    // the panel shows WECHAT_STEPS from the local service's progress record.
    steps: [],
    resultTitle: 'Released on WeChat',
    resultDetail: 'Every WeChat user can find and play it.',
    resultAction: 'Open WeChat console',
    resultHref: WECHAT_CONSOLE.href,
  },
  {
    id: 'douyin-minigame',
    group: 'China',
    name: 'Douyin Mini Game',
    effort: '3 steps in Douyin tools · not automated yet',
    badge: '抖',
    icon: 'douyin',
    steps: [
      {
        short: 'Account',
        title: 'Get a Mini Game AppID',
        why: 'Only your Douyin developer account can get an AppID.',
        todo: ['Sign in to the Douyin developer console; register a Mini Game if you do not have one', 'Copy the AppID'],
        links: [DOUYIN_CONSOLE],
        cta: 'Next step',
      },
      {
        short: 'Upload',
        title: 'Create the project in Douyin DevTools and upload',
        why: 'OpenDesign cannot turn the game into a Mini Game project or upload it yet, so this is done in Douyin DevTools.',
        todo: ['Sign in to Douyin DevTools and create a Mini Game project with your AppID', 'Port the game into the project and run it in the simulator', 'Upload a test version'],
        links: [{ label: 'Douyin DevTools', href: GAME_PUBLISH_DEV_TOOLS['douyin-devtools'].downloadHref }],
        cta: 'I uploaded it',
      },
      {
        short: 'Review',
        title: 'Try it, then submit for review',
        why: 'Douyin only lets you submit for review yourself.',
        todo: ['Scan the test code with Douyin and play the test version', 'Submit it in the Douyin developer console under Version management'],
        links: [DOUYIN_CONSOLE],
        cta: 'I submitted it',
      },
    ],
    resultTitle: 'You submitted it to Douyin',
    resultDetail: 'The review result shows in the Douyin developer console',
    resultAction: 'Open Douyin developer console',
    resultHref: DOUYIN_CONSOLE.href,
  },
  {
    id: 'qq',
    group: 'China',
    name: 'QQ Mini Game',
    effort: '3 steps in QQ tools · not automated yet',
    badge: 'Q',
    icon: 'qq',
    devTool: 'qq-devtools',
    steps: [
      {
        short: 'Account',
        title: 'Get a Mini Game AppID',
        why: 'Only your QQ Mini Program account can get an AppID.',
        todo: ['Sign in to the QQ Mini Program console and create a Mini Game', 'Copy the AppID'],
        links: [QQ_CONSOLE],
        cta: 'Next step',
      },
      {
        short: 'Upload',
        title: 'Create the project in QQ DevTools and upload',
        why: 'OpenDesign cannot turn the game into a Mini Game project or upload it yet, so this is done in QQ DevTools.',
        todo: ['Sign in to QQ Mini Program DevTools and create a Mini Game project with your AppID', 'Port the game into the project and run it in the simulator', 'Upload a test version'],
        cta: 'I uploaded it',
      },
      {
        short: 'Review',
        title: 'Try it, then submit for review',
        why: 'QQ only lets you submit for review yourself.',
        todo: ['Play the test version in QQ', 'Submit it in the QQ Mini Program console'],
        links: [QQ_CONSOLE],
        cta: 'I submitted it',
      },
    ],
    resultTitle: 'You submitted it to QQ',
    resultDetail: 'The review result shows in the QQ Mini Program console',
    resultAction: 'Open QQ console',
    resultHref: QQ_CONSOLE.href,
  },
  {
    id: 'taptap',
    group: 'China',
    name: 'TapTap',
    effort: 'The Agent publishes it with TapTap CLI in the conversation · steps also here',
    badge: 'Tap',
    steps: [
      {
        short: 'Account',
        title: 'Verify your developer account and create the game',
        why: 'Only a verified TapTap developer can submit for review, and only you can verify your identity.',
        todo: [
          'Sign in to the TapTap developer center and finish developer verification (ID card for individuals, business license for companies)',
          'Click Create game and choose Mini Game as the play type',
          'Use the same game name as on your software copyright or license, with only these symbols: ：，？！~ - ·',
        ],
        links: [TAPTAP_CONSOLE],
        cta: 'Next step',
      },
      {
        kind: 'package',
        packageTarget: 'taptap',
        short: 'Download',
        title: 'Download the H5 package',
        why: 'TapTap takes a zip whose root holds one game folder with index.html directly inside it.',
        todo: ['Download the zip'],
        cta: 'Downloaded',
      },
      {
        kind: 'package',
        packageTarget: 'taptap-store',
        short: 'Store art',
        title: 'Download the store art',
        why: 'Built from the game cover and description in the sizes TapTap asks for. The Agent takes the gameplay screenshots for landscape games; portrait games need yours.',
        todo: ['Download the zip', 'Portrait game, or publishing without the Agent: take at least 3 different gameplay screenshots in the preview'],
        links: [TAPTAP_MATERIAL_DOCS],
        cta: 'Downloaded',
      },
      {
        short: 'Upload',
        title: 'Fill in the store page and upload the package',
        why: 'Uploading needs your TapTap developer account.',
        todo: [
          'Open Store, then Store info: the icon, the 16:9 image, 3 or more screenshots and the description go here; the Agent uploads the ones it made',
          'If players can download or play it, TapTap\'s material rules also ask for a gameplay video of 15 seconds or more',
          'Open Store, then Mini Game, then Package management: click Upload package, choose the H5 zip and the same orientation as the game',
          'The Agent in the conversation is doing this with TapTap CLI; sign in when it sends you the link',
        ],
        links: [TAPTAP_CONSOLE, TAPTAP_CLI_DOCS],
        cta: 'I uploaded it',
      },
      {
        short: 'Review',
        title: 'Fill in qualifications, then submit for review',
        why: 'TapTap only lets you submit for review yourself.',
        todo: [
          'Open Store, then Mini Game, then Qualifications, and fill them in',
          'Check in Qualifications whether you need a license number (in-app purchases or text story simulation can require one); without one, choose Live (trial version) or Playable',
          'Open the development version, click Submit for review, set the status and launch time, then submit',
        ],
        links: [TAPTAP_CONSOLE],
        cta: 'I submitted it',
      },
    ],
    resultTitle: 'You submitted it to TapTap',
    resultDetail: 'A new game is usually reviewed in 1–3 days; the result shows in the TapTap developer center',
    resultAction: 'Open TapTap developer center',
    resultHref: TAPTAP_CONSOLE.href,
  },
  {
    id: 'xiaohongshu',
    group: 'China',
    name: 'Xiaohongshu Mini Tool',
    effort: 'Download the package · upload in Builder Hub',
    badge: '书',
    icon: 'xiaohongshu',
    steps: [
      {
        kind: 'package',
        packageTarget: 'xiaohongshu',
        short: 'Download',
        title: 'Download the offline package',
        why: 'Xiaohongshu does not allow inline scripts, so the scripts are moved into files.',
        todo: ['Download the zip'],
        cta: 'Downloaded',
      },
      {
        short: 'Upload',
        title: 'Upload in Builder Hub and submit',
        why: 'Uploading needs your Xiaohongshu account.',
        todo: ['Open the Xiaohongshu creator platform, then Builder Hub, then Mini Tools', 'Create a Mini Tool and upload the zip', 'Fix anything its check reports, then submit for review'],
        links: [
          { label: 'Open Builder Hub', href: 'https://creator.xiaohongshu.com/new/red-app' },
          { label: 'Mini Tool docs', href: 'https://miniapp-sandbox.xiaohongshu.com/minitool/doc' },
        ],
        cta: 'I submitted it',
      },
    ],
    resultTitle: 'You submitted it to Xiaohongshu',
    resultDetail: 'The review result shows in Builder Hub',
    resultAction: 'Open Builder Hub',
    resultHref: 'https://creator.xiaohongshu.com/new/red-app',
  },
  {
    id: 'douyin',
    group: 'China',
    name: 'Douyin Interactive Space',
    effort: 'Invite code · download the package · upload yourself',
    badge: '抖',
    icon: 'douyin',
    steps: [
      {
        kind: 'package',
        packageTarget: 'douyin',
        short: 'Download',
        title: 'Download the package',
        why: 'Interactive Space takes a zip with index.html at the root, up to 8 MB.',
        todo: ['Download the zip'],
        cta: 'Downloaded',
      },
      {
        short: 'Upload',
        title: 'Create the work, upload and publish',
        why: 'Interactive Space opens by invite code, and only your Douyin account can upload.',
        todo: [
          'Sign in to the Douyin creator platform; enter an invite code if Interactive Space is not open yet',
          'Create a work, fill in the title and icon, and upload the zip',
          'Scan the test code with the Douyin app and play it',
          'Click Publish to submit for review',
        ],
        links: [{ label: 'Open Douyin creator platform', href: 'https://vcreate.douyin.com/' }],
        cta: 'I submitted it',
      },
    ],
    resultTitle: 'You submitted it to Douyin',
    resultDetail: 'Douyin sends the review result as an in-app message',
    resultAction: 'Open Douyin creator platform',
    resultHref: 'https://vcreate.douyin.com/',
  },
  {
    id: 'itch',
    group: 'Global',
    name: 'itch.io',
    effort: 'Download the zip · upload on itch.io',
    badge: 'it',
    steps: [
      {
        kind: 'package',
        packageTarget: 'itch',
        short: 'Download',
        title: 'Download the HTML5 zip',
        why: 'itch.io plays HTML5 games from a zip with index.html at the root.',
        todo: ['Download the zip'],
        cta: 'Downloaded',
      },
      {
        short: 'Upload',
        title: 'Create the page and upload',
        why: 'Creating the page needs your itch.io account.',
        todo: ['Create a new project', 'Set Kind of project to HTML and upload the zip', 'Tick "This file will be played in the browser"', 'Save, then set the page to Public'],
        links: [{ label: 'Create project', href: 'https://itch.io/game/new' }],
        cta: 'I published it',
      },
    ],
    resultTitle: 'You published it on itch.io',
    resultDetail: 'Your page is on your itch.io dashboard',
    resultAction: 'Open itch.io dashboard',
    resultHref: 'https://itch.io/dashboard',
  },
  {
    id: 'telegram',
    group: 'Global',
    name: 'Telegram Mini App',
    effort: 'Uses the OpenDesign link · set up in BotFather',
    badge: 'TG',
    icon: 'telegram',
    steps: [
      {
        kind: 'link',
        short: 'Game link',
        title: 'Get the game link',
        why: 'A Telegram Mini App opens a web address. The OpenDesign game link is used for it.',
        todo: ['Publish the OpenDesign link'],
        cta: 'Next step',
      },
      {
        short: 'Bot',
        title: 'Attach the game to a bot',
        why: 'Only you can create bots with BotFather.',
        todo: ['Open BotFather and send /newbot to create a bot', 'Send /mybots, choose your bot, then Bot Settings, then Menu Button, and paste the game link'],
        links: [{ label: 'Open BotFather', href: 'https://t.me/BotFather' }],
        cta: 'Next step',
      },
    ],
    resultTitle: 'You attached it to your Telegram bot',
    resultDetail: 'It opens from the bot menu button',
  },
  {
    id: 'playable-ad',
    group: 'Ads',
    name: 'Playable ad export',
    effort: 'No account needed · download and upload yourself',
    badge: 'Ad',
    steps: [
      {
        short: 'Configure',
        title: 'Configure ad export',
        why: 'Pick an ad network and add at least one store link for the download button.',
        todo: [],
        pick: PLAYABLE_NETWORKS.map(network => network.name),
        fields: [
          { label: 'iOS App Store link', placeholder: 'https://apps.apple.com/app/id…' },
          { label: 'Google Play link', placeholder: 'https://play.google.com/store/apps/details?id=…' },
        ],
        cta: 'Build package',
      },
      {
        kind: 'package',
        packageTarget: 'playable',
        short: 'Download',
        title: 'Download the playable ad',
        why: 'Upload it in your ad account and preview it there before going live.',
        todo: ['Download the package', 'Upload it in your ad network console and preview it there'],
        cta: 'I downloaded it',
      },
    ],
    resultTitle: 'You downloaded the playable ad package',
    resultDetail: 'Upload it in your ad account and preview it there',
  },
];

export function gamePublishPlatform(id: GamePublishPlatformId | undefined): GamePublishPlatform | undefined {
  return GAME_PUBLISH_PLATFORMS.find(platform => platform.id === id);
}

/**
 * Playable ad for one network chosen from its own tile: the same steps without the network choice,
 * named after the network, with its console linked under the package step.
 */
export function playableAdPlatform(network: PlayableNetwork): GamePublishPlatform {
  const base = gamePublishPlatform('playable-ad')!;
  return {
    ...base,
    name: network.short ?? network.name,
    badge: network.badge,
    icon: network.icon,
    steps: base.steps.map(step => {
      // The network is already chosen by its tile: keep the store links, drop the network choice.
      if (step.pick) return { ...step, pick: undefined, why: 'Add at least one store link for the download button.' };
      return step.kind === 'package' && network.console.href
        ? { ...step, links: [{ label: network.console.label, href: network.console.href }] }
        : step;
    }),
    resultAction: network.console.href ? network.console.label : undefined,
    resultHref: network.console.href,
  };
}

/** The steps the session actually follows: a network picked from its tile skips the network step. */
export function sessionPublishPlatform(session: { platformId?: GamePublishPlatformId; network?: PlayableNetworkId } | undefined): GamePublishPlatform | undefined {
  if (session?.platformId === 'playable-ad' && session.network) {
    const network = playableNetwork(session.network);
    if (network) return playableAdPlatform(network);
  }
  return gamePublishPlatform(session?.platformId);
}

/** Store links must be https URLs; at least one is needed. */
export function storeLinkProblem(inputs: Record<string, string>): string | undefined {
  const ios = inputs['iOS App Store link']?.trim();
  const android = inputs['Google Play link']?.trim();
  if (!ios && !android) return 'Add at least one store link.';
  for (const value of [ios, android]) {
    if (value && !/^https:\/\/\S+$/i.test(value)) return 'Store links must start with https://';
  }
  return undefined;
}

/** WeChat progress shown in the panel, in order. Names match the steps the Agent guides (one message each). */
export const WECHAT_STEPS: ReadonlyArray<{ key: WechatStepKey; name: string; later?: boolean; byUser?: boolean }> = [
  { key: 'account', name: 'Mini Game account', byUser: true },
  { key: 'appid', name: 'AppID' },
  { key: 'key', name: 'Upload key' },
  { key: 'ip', name: 'IP allowlist' },
  { key: 'port', name: 'Port to Mini Game' },
  { key: 'preview', name: 'Preview code' },
  { key: 'upload', name: 'Upload' },
  { key: 'testers', name: 'Trial version and testers', byUser: true },
  { key: 'category', name: 'Service category', later: true, byUser: true },
  { key: 'review', name: 'Review', later: true, byUser: true },
  { key: 'filing', name: 'Filing (owner only)', later: true, byUser: true },
  { key: 'release', name: 'Release on WeChat', later: true, byUser: true },
];
