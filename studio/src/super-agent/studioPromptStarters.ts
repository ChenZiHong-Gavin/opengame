import gameRacingArt from '../motion/game/art/genre-home-racing.webp';
import gameShooterArt from '../motion/game/art/genre-home-shooter.webp';
import gameCasualArt from '../motion/game/art/genre-home-casual.webp';
import gamePlatformerArt from '../motion/game/art/genre-home-platformer.webp';
import settingCyberpunkArt from '../motion/game/art/setting-cyberpunk.webp';
import settingFantasyArt from '../motion/game/art/setting-fantasy.webp';
import styleAnimeArt from '../motion/game/art/style-anime.webp';
import seedanceHeroArt from '../motion/model-hubs/seedance-2-5/hero.webp';
import gptImageHeroArt from '../motion/model-hubs/gpt-image-2-6/hero.webp';
import magi2PlanetArt from '../motion/black-friday-modal/magi2-planet-poster.webp';
import bfHeroArt from '../motion/bf-upgrade-background.webp';
import saVideoArt from '../motion/scene-art/super-agent/video.webp';
import saImageArt from '../motion/scene-art/super-agent/image.webp';
import saAudioArt from '../motion/scene-art/super-agent/audio.webp';
import komonaSunsetArt from '../motion/scene-art/komona-sunset.webp';
import sofaRelightArt from '../motion/scene-art/sofa-relight.webp';

export type PromptStarterStudio =
  | 'default'
  | 'game'
  | 'motion'
  | 'design'
  | 'image'
  | 'video'
  | 'music'
  | 'sfx'
  | 'speech';

export interface StudioPromptStarter {
  id: string;
  label: string;
  hint: string;
  prompt: string;
  coverUrl: string;
}

interface LocalizedFeaturedCard {
  id: string;
  coverUrl: string;
  en: { label: string; hint: string; prompt: string };
  zh: { label: string; hint: string; prompt: string };
}

interface LocalizedInspirationPool {
  en: readonly string[];
  zh: readonly string[];
}

/**
 * Curated 4 high-CTR featured cards per studio (shown beneath the composer).
 * Uses top designer-crafted covers and distinct prompts that never overlap with RANDOM_INSPIRATIONS.
 */
const FEATURED_CARDS: Record<PromptStarterStudio, readonly LocalizedFeaturedCard[]> = {
  default: [
    {
      id: 'default-featured-drift',
      coverUrl: gameRacingArt,
      en: {
        label: 'Neon street drift',
        hint: 'Playable 3D racer · nitro boost',
        prompt: 'Build a playable neon street drift racing game with one-hand steering, nitro boost pads, combo drift scoring, and instant mobile replay.',
      },
      zh: {
        label: '霓虹街头漂移',
        hint: '爆款赛车 · 单手氮气漂移',
        prompt: '做一个霓虹街头漂移赛车小游戏，支持单手转向、氮气加速带、连漂加分和即时重开，手机竖屏直接就能玩。',
      },
    },
    {
      id: 'default-featured-launch-film',
      coverUrl: seedanceHeroArt,
      en: {
        label: 'Cinematic launch film',
        hint: '15s motion · 3D reveal',
        prompt: 'Create a 15-second cinematic product launch motion video with bold kinetic typography, glowing emerald lighting, and a sleek 3D product reveal.',
      },
      zh: {
        label: '新品发布大片',
        hint: '15s 电影动效 · 3D 亮相',
        prompt: '做一支 15 秒电影级新品发布动效短片，大字卡点转场、暗调霓虹光影与高质感 3D 产品亮相，结尾品牌定格。',
      },
    },
    {
      id: 'default-featured-ai-site',
      coverUrl: gptImageHeroArt,
      en: {
        label: 'High-converting site',
        hint: 'Editorial hero · interactive demo',
        prompt: 'Design a sleek, high-converting AI creative studio landing page with a bold hero showcase, interactive feature tabs, pricing cards, and FAQ.',
      },
      zh: {
        label: '高转化品牌官网',
        hint: '首屏大片 · 交互卖点与定价',
        prompt: '设计一个高级极简的 AI 创意产品官网，包含强视觉首屏、可切换核心卖点演示、清晰定价表和常见问题区。',
      },
    },
    {
      id: 'default-featured-space-shooter',
      coverUrl: gameShooterArt,
      en: {
        label: 'Cyber boss shooter',
        hint: 'Arcade hit · 3 boss stages',
        prompt: 'Build a cyber-neon arcade space shooter with rapid-fire upgrades, shield pickups, screen-shake hitstop, and 3 escalating boss fights.',
      },
      zh: {
        label: '赛博星际射击',
        hint: '高燃街机 · 3 关 Boss 战',
        prompt: '做一个赛博霓虹星际射击小游戏，带火力升级、护盾掉落、爽快顿帧打击感和 3 关递增 Boss 战。',
      },
    },
  ],
  game: [
    {
      id: 'game-featured-racing',
      coverUrl: gameRacingArt,
      en: {
        label: 'Midnight drift racer',
        hint: 'Top hit · nitro & traffic',
        prompt: 'Build a midnight highway drift racing game with near-miss nitro multipliers, rival cars, glowing tail-light trails, and 9:16 touch controls.',
      },
      zh: {
        label: '午夜高速漂移',
        hint: '热门飙车 · 贴车氮气连击',
        prompt: '做一个午夜高速漂移赛车游戏，支持擦肩氮气倍率、对手超车、发光尾灯拖尾，适配 9:16 竖屏单指操控。',
      },
    },
    {
      id: 'game-featured-shooter',
      coverUrl: gameShooterArt,
      en: {
        label: 'Galactic boss blitz',
        hint: 'Bullet hell · weapon upgrades',
        prompt: 'Build a fast-paced sci-fi starfighter shooter where defeated enemies drop twin-laser and shield power-ups leading into an epic mothership boss.',
      },
      zh: {
        label: '星际战机突袭',
        hint: '弹幕爽游 · 武器掉落升级',
        prompt: '做一个快节奏科幻战机射击游戏，击落敌机掉落双联激光与护盾道具，最终迎战巨型母舰 Boss。',
      },
    },
    {
      id: 'game-featured-casual',
      coverUrl: gameCasualArt,
      en: {
        label: 'One-tap fruit merge',
        hint: 'Addictive physics · high score',
        prompt: 'Create an ultra-satisfying one-tap physics merge game with bouncy juicy animations, chain-combo bursts, cheerful sound cues, and a daily best score.',
      },
      zh: {
        label: '解压物理合成',
        hint: '魔性上头 · 连锁爆分特效',
        prompt: '做一个超解压的一指物理合成小游戏，Q 弹碰撞动画、连锁合成爆分特效、清脆音效和最高分挑战。',
      },
    },
    {
      id: 'game-featured-platformer',
      coverUrl: gamePlatformerArt,
      en: {
        label: 'Cyber rooftop runner',
        hint: 'Double jump · dash & coins',
        prompt: 'Build a stylish side-scrolling cyber rooftop platformer with crisp double-jump, air-dash rings, coin combos, and 3 hand-crafted neon stages.',
      },
      zh: {
        label: '霓虹屋顶跑酷',
        hint: '二段跳冲刺 · 3 关挑战',
        prompt: '做一个横版霓虹屋顶跑酷动作游戏，手感干脆的二段跳与空中冲刺、金币连击和 3 个递增难度关卡。',
      },
    },
  ],
  motion: [
    {
      id: 'motion-featured-launch',
      coverUrl: seedanceHeroArt,
      en: {
        label: 'Flagship launch film',
        hint: '15s dark luxury · beat sync',
        prompt: 'Create a 15-second flagship product launch motion film with dramatic rim lighting, beat-synced headline reveals, and a signature logo outro.',
      },
      zh: {
        label: '旗舰新品发布片',
        hint: '15s 暗调大片 · 卡点揭晓',
        prompt: '做一支 15 秒旗舰新品发布动效大片，电影级轮廓光、节奏卡点大字揭晓与极具记忆点的品牌 Logo 定格。',
      },
    },
    {
      id: 'motion-featured-3d-planet',
      coverUrl: magi2PlanetArt,
      en: {
        label: '3D sci-fi brand sting',
        hint: '8s orbital reveal · 4K look',
        prompt: 'Create an 8-second 3D orbital brand intro with luminous planetary light sweeps, crisp glassmorphic typography, and smooth camera pull-back.',
      },
      zh: {
        label: '3D 科幻品牌片头',
        hint: '8s 星球光效 · 电影运镜',
        prompt: '做一段 8 秒 3D 科幻星球光效品牌片头，流光扫过、毛玻璃立体标题浮现与丝滑拉远运镜。',
      },
    },
    {
      id: 'motion-featured-reel',
      coverUrl: saVideoArt,
      en: {
        label: 'Viral social promo',
        hint: '12s vertical · fast cuts',
        prompt: 'Make a 12-second high-energy vertical promo reel with kinetic captions, elastic UI card pop-ins, and a punchy call-to-action end frame.',
      },
      zh: {
        label: '爆款社媒推广短片',
        hint: '12s 竖屏 · 弹性卡片快切',
        prompt: '做一支 12 秒高转化竖屏社媒推广短片，动态字幕卡点、弹性功能卡片弹出与强引导结尾 CTA。',
      },
    },
    {
      id: 'motion-featured-metrics',
      coverUrl: bfHeroArt,
      en: {
        label: 'Growth story charts',
        hint: '12s animated KPIs · clean',
        prompt: 'Create a 12-second animated growth story where revenue bars and trend curves rise on beat with glowing milestone badges popping into view.',
      },
      zh: {
        label: '数据增长故事动效',
        hint: '12s 曲线生长 · 里程碑弹出',
        prompt: '做一段 12 秒业绩增长可视化动效，柱状图与曲线随节拍跃升并弹出关键里程碑数字徽章。',
      },
    },
  ],
  design: [
    {
      id: 'design-featured-landing',
      coverUrl: gptImageHeroArt,
      en: {
        label: 'AI flagship landing',
        hint: 'Dark sleek · pricing & CTA',
        prompt: 'Design a flagship AI product landing page with a dramatic dark hero, 3 interactive capability cards, transparent pricing tiers, and FAQ.',
      },
      zh: {
        label: '旗舰 AI 产品官网',
        hint: '暗黑科技 · 卖点与定价表',
        prompt: '设计一个旗舰级暗黑科技 AI 产品官网，强视觉主 Hero、3 张交互能力卡片、清晰套餐定价与 FAQ。',
      },
    },
    {
      id: 'design-featured-portfolio',
      coverUrl: saImageArt,
      en: {
        label: 'Creative studio showcase',
        hint: 'Editorial grid · hover preview',
        prompt: 'Design an editorial creative studio portfolio website with an asymmetric masonry showcase, smooth hover previews, and a clean project inquiry drawer.',
      },
      zh: {
        label: '设计工作室作品集',
        hint: '杂志画廊 · 悬停预览',
        prompt: '设计一个杂志风创意工作室作品集官网，错落画廊网格、丝滑悬停预览与简洁合作预约入口。',
      },
    },
    {
      id: 'design-featured-deck',
      coverUrl: bfHeroArt,
      en: {
        label: 'Investor pitch deck',
        hint: '8 slides · story & metrics',
        prompt: 'Create an 8-slide investor pitch deck in a bold modern dark theme covering market gap, live product showcase, traction charts, and 12-month roadmap.',
      },
      zh: {
        label: '融资路演 PPT',
        hint: '8 页高质感 · 故事与数据',
        prompt: '做一套 8 页现代深色融资路演 PPT，完整覆盖市场机会、产品演示、核心增长数据与 12 个月路线图。',
      },
    },
    {
      id: 'design-featured-app',
      coverUrl: sofaRelightArt,
      en: {
        label: 'Interactive focus app',
        hint: 'Live timer · cozy stats',
        prompt: 'Build a warm minimalist Pomodoro focus web app with ambient mode toggles, task checklist, satisfying completion sounds, and a daily streak chart.',
      },
      zh: {
        label: '极简互动专注应用',
        hint: '实时计时 · 清单与打卡',
        prompt: '做一个温暖极简的互动番茄钟网页应用，支持氛围模式切换、待办清单、完成提示音与每日专注打卡统计。',
      },
    },
  ],
  image: [
    {
      id: 'image-featured-cyberpunk',
      coverUrl: settingCyberpunkArt,
      en: {
        label: 'Cyberpunk rain alley',
        hint: '35mm film · neon reflection',
        prompt: 'Silver sports car parked in a rain-slicked neon Tokyo alley at night, vivid puddle reflections, 35mm anamorphic lens, teal and amber cinematic contrast.',
      },
      zh: {
        label: '赛博雨夜街头',
        hint: '35mm 胶片 · 霓虹水面倒影',
        prompt: '雨夜霓虹东京巷口，银色跑车停在反光积水旁，35mm 宽银幕胶片质感，青橙冷暖电影光影对比，超清细节。',
      },
    },
    {
      id: 'image-featured-anime',
      coverUrl: styleAnimeArt,
      en: {
        label: 'Anime fantasy key art',
        hint: 'Studio grade · dramatic sky',
        prompt: 'High-craft anime key visual of a young adventurer standing on a floating sky cliff at golden sunset, wind-swept cloak, glowing ruins in the distance.',
      },
      zh: {
        label: '二次元幻想主视觉',
        hint: '番剧海报级 · 落日浮空岛',
        prompt: '番剧海报级二次元主视觉，少年冒险者站在落日金色浮空悬崖边，披风猎猎飞扬，远处是发光天空遗迹。',
      },
    },
    {
      id: 'image-featured-editorial',
      coverUrl: gptImageHeroArt,
      en: {
        label: 'Luxury product shoot',
        hint: 'Studio light · travertine',
        prompt: 'Sculptural frosted amber perfume bottle on natural travertine stone, warm morning sunlight through palm fronds, ultra-clean luxury editorial photography.',
      },
      zh: {
        label: '高定商业产品大片',
        hint: '棚拍光影 · 天然洞石质感',
        prompt: '雕塑感磨砂琥珀香水瓶置于天然洞石台面，晨光透过棕榈叶洒下柔和阴影，高定杂志级商业静物摄影。',
      },
    },
    {
      id: 'image-featured-fantasy',
      coverUrl: settingFantasyArt,
      en: {
        label: 'Mythic world concept',
        hint: 'Game art · volumetric rays',
        prompt: 'Epic fantasy citadel carved into a misty waterfall mountain, glowing crystal bridges, volumetric golden sunbeams, AAA game environment concept art.',
      },
      zh: {
        label: '史诗奇幻概念场景',
        hint: '3A 游戏美术 · 体积圣光',
        prompt: '建在云雾瀑布巨峰之上的史诗奇幻主城，发光水晶长桥与金色体积阳光，3A 级游戏场景概念原画。',
      },
    },
  ],
  video: [
    {
      id: 'video-featured-cinematic',
      coverUrl: seedanceHeroArt,
      en: {
        label: 'Canyon FPV flythrough',
        hint: 'Photoreal · golden mist',
        prompt: 'FPV drone gliding smoothly through a sun-drenched misty prehistoric canyon, golden sunbeams piercing ancient moss cliffs, photorealistic cinema camera.',
      },
      zh: {
        label: '峡谷 FPV 穿越镜头',
        hint: '电影写实 · 金色晨雾',
        prompt: 'FPV 无人机丝滑俯冲穿越晨雾弥漫的远古青苔大峡谷，金色丁达尔阳光穿透绝壁，电影级写实镜头。',
      },
    },
    {
      id: 'video-featured-planet',
      coverUrl: magi2PlanetArt,
      en: {
        label: 'Orbital sunrise shot',
        hint: 'Sci-fi 4K · slow push-in',
        prompt: 'Slow cinematic camera push-in toward a luminous blue planet rising over a sleek orbital station horizon, volumetric starlight and subtle lens flare.',
      },
      zh: {
        label: '星际轨道日出镜头',
        hint: '科幻 4K · 缓慢推进',
        prompt: '镜头缓慢推近，湛蓝星球在空间站地平线缓缓升起，体积星光与柔和光学炫光，科幻大片质感。',
      },
    },
    {
      id: 'video-featured-drift',
      coverUrl: gameRacingArt,
      en: {
        label: 'Neon rain drift shot',
        hint: 'Slow-mo · lens splash',
        prompt: 'Low-angle tracking shot of a sports car drifting through a rain-soaked neon street at night, water spray hitting the lens, anamorphic slow motion.',
      },
      zh: {
        label: '霓虹雨夜低机位漂移',
        hint: '慢动作 · 水花溅射镜头',
        prompt: '超低机位跟拍跑车在雨夜霓虹街头甩尾漂移，水花飞溅镜头，变形宽银幕炫光与电影慢动作。',
      },
    },
    {
      id: 'video-featured-sunset',
      coverUrl: komonaSunsetArt,
      en: {
        label: 'Golden coast aerial',
        hint: 'Warm film · gentle waves',
        prompt: 'Warm 35mm aerial dolly shot sweeping over a golden sunset coastline as turquoise waves roll onto volcanic sand, dreamy travel cinema aesthetic.',
      },
      zh: {
        label: '落日海岸航拍大片',
        hint: '胶片暖调 · 海浪推进',
        prompt: '温暖 35mm 胶片质感航拍掠过金色落日海岸线，碧蓝海浪轻拍黑色火山沙滩，治愈系旅行电影美学。',
      },
    },
  ],
  music: [
    {
      id: 'music-featured-lofi',
      coverUrl: saAudioArt,
      en: {
        label: 'Lo-fi Tokyo night',
        hint: 'Warm keys · 85 BPM',
        prompt: 'Lo-fi synthwave instrumental for a late-night train ride through Tokyo, warm electric piano chords, soft vinyl crackle, relaxed 85 BPM beat.',
      },
      zh: {
        label: 'Lo-fi 东京夜车',
        hint: '温暖电钢琴 · 85 BPM',
        prompt: '东京深夜电车主题 Lo-fi 合成器纯音乐，温暖电钢琴和弦、轻微黑胶底噪与舒缓 85 BPM 节拍。',
      },
    },
    {
      id: 'music-featured-boss',
      coverUrl: gameShooterArt,
      en: {
        label: 'Arcade boss anthem',
        hint: '8-bit electro · 140 BPM',
        prompt: 'High-energy chiptune electro boss battle theme with punchy 8-bit synth leads, driving bassline, and exciting 140 BPM arcade rhythm.',
      },
      zh: {
        label: '街机 Boss 战电音',
        hint: '高燃 8-bit · 140 BPM',
        prompt: '高燃 8-bit 电子游戏 Boss 战配乐，犀利合成器主旋律、动感贝斯线与 140 BPM 紧迫节奏。',
      },
    },
    {
      id: 'music-featured-folk',
      coverUrl: komonaSunsetArt,
      en: {
        label: 'Sunlit acoustic folk',
        hint: 'Fingerpicked · cozy',
        prompt: 'Warm acoustic indie-folk instrumental with fingerpicked guitar, gentle upright bass, and bright sunlit campfire atmosphere.',
      },
      zh: {
        label: '清晨木吉他民谣',
        hint: '指弹吉他 · 阳光治愈',
        prompt: '温暖清晨指弹木吉他独立民谣纯音乐，轻柔低音提琴铺底，阳光治愈氛围。',
      },
    },
  ],
  sfx: [
    {
      id: 'sfx-featured-coin',
      coverUrl: gameCasualArt,
      en: {
        label: 'Arcade coin combo',
        hint: 'Rising chime · crisp',
        prompt: 'Crisp retro arcade coin pickup sound with a rising sparkling chime combo effect, clean studio finish.',
      },
      zh: {
        label: '街机连击金币',
        hint: '清脆递升 · 游戏拾取音',
        prompt: '清脆复古街机拾取金币音效，带音调递升的闪耀连击尾音，干净无杂音。',
      },
    },
    {
      id: 'sfx-featured-shield',
      coverUrl: gameShooterArt,
      en: {
        label: 'Sci-fi energy shield',
        hint: 'Crystalline whoosh',
        prompt: 'Futuristic sci-fi energy shield activation whoosh with harmonic crystalline hum and subtle sub-bass thump.',
      },
      zh: {
        label: '科幻护盾开启',
        hint: '能量谐波 · 低频脉冲',
        prompt: '未来科幻能量护盾启动音效，清澈晶莹谐波伴随低频脉冲收尾。',
      },
    },
    {
      id: 'sfx-featured-rain',
      coverUrl: saAudioArt,
      en: {
        label: 'Cozy window rain',
        hint: 'Soft evening ambience',
        prompt: 'Gentle evening rain tapping softly on a cozy glass window with distant muted thunder ambience.',
      },
      zh: {
        label: '雨滴敲窗环境音',
        hint: '深夜细雨 · 治愈白噪',
        prompt: '夜晚细雨轻敲玻璃窗的治愈环境音，远处隐约传来柔和闷雷声。',
      },
    },
  ],
  speech: [
    {
      id: 'speech-featured-keynote',
      coverUrl: seedanceHeroArt,
      en: {
        label: 'Keynote launch intro',
        hint: 'Confident studio voice',
        prompt: 'Welcome to the future of creation. Turn one simple sentence into a playable game, a motion film, or a live website—in minutes.',
      },
      zh: {
        label: '新品发布会开场',
        hint: '大气稳重 · 发布会旁白',
        prompt: '欢迎来到创作的新时代。只需一句话，就能在几分钟内把灵感变成可玩的游戏、动效短片或可发布网站。',
      },
    },
    {
      id: 'speech-featured-trailer',
      coverUrl: gameShooterArt,
      en: {
        label: 'Game trailer voice',
        hint: 'Energetic announcer',
        prompt: 'Three waves. One ship. Zero mercy. Power up your shields and survive the neon galaxy!',
      },
      zh: {
        label: '游戏预告片播报',
        hint: '热血节奏 · 预告片配音',
        prompt: '三波强敌，一艘孤舰，绝不手软。启动护盾，在霓虹星际中杀出重围！',
      },
    },
    {
      id: 'speech-featured-story',
      coverUrl: komonaSunsetArt,
      en: {
        label: 'Cozy story intro',
        hint: 'Warm soothing tone',
        prompt: 'On a quiet little island beyond the clouds, every tiny seed hides a warm lantern waiting to glow.',
      },
      zh: {
        label: '治愈故事导语',
        hint: '温柔舒缓 · 故事开场',
        prompt: '在云端尽头的一座安静小岛上，每一颗小小的种子里，都藏着一盏等待点亮的温暖灯火。',
      },
    },
  ],
};

/**
 * Independent 10-prompt random inspiration pool per studio (0% overlap with FEATURED_CARDS).
 * Powers both the "Random inspiration" button and the rotating empty-state placeholder.
 */
const RANDOM_INSPIRATIONS: Record<PromptStarterStudio, LocalizedInspirationPool> = {
  default: {
    zh: [
      '做一个像素风猫咪咖啡馆经营小游戏，顾客点单、手冲拉花、攒金币升级烘焙机。',
      '设计一个极简黑白瑞士平面风格的独立摄影师作品集官网，带全屏画廊灯箱。',
      '做一支 12 秒潮流球鞋发售倒计时动效短视频，霓虹描边、高速缩放与节奏字幕。',
      '做一个可以拖拽拼搭的网页版极简白噪音混音台：雨声、壁炉、咖啡馆和森林风声自由调音量。',
      '做一个复古街机弹球打砖块游戏，击碎砖块随机掉落三球分裂和激光板道具。',
      '设计一套 6 页极简风个人年度复盘 PPT，包含年度关键词、高光时间轴与下年目标。',
      '做一段 10 秒 App 图标液体融合变换动效，极光绿到深空黑丝滑渐变。',
      '做一个互动式旅行预算与行程规划网页，支持按天拖拽景点并自动算总花费。',
      '做一个双人同屏复古像素乒乓对战游戏，带必杀弧线球和加速狂暴模式。',
      '做一支 15 秒独立音乐节宣传片头，大号粗体文字随鼓点炸裂入场。',
    ],
    en: [
      'Build a cozy pixel cat café management game where players brew lattes, serve quirky guests, and upgrade espresso machines.',
      'Design a minimalist Swiss-grid photographer portfolio website with full-bleed gallery lightbox and smooth page transitions.',
      'Create a 12-second sneaker drop countdown motion reel with neon outline trails, rapid zooms, and beat-synced typography.',
      'Build an interactive ambient sound mixer web app combining rain, fireplace, café murmur, and forest wind sliders.',
      'Build a retro neon brick-breaker arcade game with multiball splits, laser paddles, and combo multiplier sparks.',
      'Create a clean 6-slide annual personal review deck with highlight timeline, key metrics, and next-year goals.',
      'Make a 10-second liquid-morph app icon reveal animation transitioning smoothly from emerald glow to deep obsidian.',
      'Build an interactive trip planner web app with day-by-day drag-and-drop itinerary cards and live budget totals.',
      'Build a local 2-player retro neon pong duel with curved power shots and sudden-death overdrive mode.',
      'Create a 15-second indie music festival teaser opener with bold kinetic headlines synced to heavy drum hits.',
    ],
  },
  game: {
    zh: [
      '做一个复古地牢肉鸽刷宝游戏，每波结束随机 3 选 1 武器词条，爽快割草 2 分钟一局。',
      '做一个治愈系海底钓鱼图鉴游戏，看浮标抖动拉杆钓起发光水母和深海巨鲸。',
      '做一个节奏音游四轨打拍挑战，配合荧光轨道、连击燃烧特效与 Perfect 精准判定。',
      '做一个俯视角坦克迷宫大乱斗，炮弹可以撞墙反弹，支持闯关和无尽生存。',
      '做一个极简几何塔防小游戏，拖拽部署激光塔、冰冻塔和连锁闪电塔守卫基地。',
      '做一个像素风中华小当家炒菜挑战游戏，按节奏颠勺加料、控制火候冲击五星好评。',
      '做一个重力反转跑酷小游戏，点一下屏幕上下翻转重力，躲避激光门和旋转锯齿。',
      '做一个末日荒原改装战车闯关游戏，撞飞障碍物收集废铁升级引擎与装甲。',
      '做一个可爱猫咪叠叠乐物理平衡游戏，看准时机松手把猫咪高塔叠上云霄。',
      '做一个经典贪吃蛇霓虹进化版，吃下能量豆触发短暂加速无敌并留下彩虹尾迹。',
    ],
    en: [
      'Build a snappy top-down dungeon roguelike with 3-choice skill cards after every wave and punchy 2-minute runs.',
      'Build a cozy deep-sea fishing collection game with bobber timing, glowing jellyfish catches, and an illustrated logbook.',
      'Create a 4-lane cyber rhythm tapper with glowing note highways, fever combo trails, and Perfect/Great timing feedback.',
      'Build a top-down ricochet tank arena where shells bounce off maze walls across 5 escalating stages.',
      'Create a sleek geometric tower defense game with laser, frost, and chain-lightning turrets and instant wave speed-up.',
      'Build a fast-paced pixel street-food wok cooking game: toss ingredients on beat, control heat, and chase 5-star combos.',
      'Build a one-tap gravity-flip runner where tapping inverts floor and ceiling through laser gates and moving spikes.',
      'Create a wasteland armored-buggy smash game where players collect scrap to upgrade turbo boosters and ram shields.',
      'Build a charming physics cat-stacking tower game with wobbly balance, wind gusts, and cloud-height milestones.',
      'Build a neon evolution snake game with boost dashes, energy orbs, and rainbow trail multipliers.',
    ],
  },
  motion: {
    zh: [
      '做一段 10 秒快节奏动态排版开场动画，黑白高对比大字斜切入场配清脆节拍感。',
      '做一个 3D 悬浮手机应用亮点展示，3 个核心界面卡片依次弹出并高亮微交互。',
      '做一支 15 秒电商大促倒计时横幅动效，数字翻牌跳动、金属质感流光扫过。',
      '做一段 8 秒极简科技感 Logo 线条描绘动画，几何图形汇聚成完整品牌标识。',
      '做一支 12 秒播客/音频节目波形可视化短片，声波随节奏跃动并同步滚动金句字幕。',
      '做一段 10 秒产品功能对比分屏动效：左侧旧流程卡顿，右侧一键自动化丝滑完成。',
      '做一支 15 秒咖啡品牌生活方式氛围短片，柔和胶片颗粒、手写体标题与暖色淡入淡出。',
      '做一段 10 秒开发者工具代码演示动效，终端命令逐行敲入后瞬间展开可视化界面。',
      '做一支 12 秒年度荣誉榜单揭晓动画，前三名卡片带聚光灯和微粒子依次翻牌亮相。',
      '做一段 8 秒赛博霓虹故障风转场片头，适合游戏直播或科技频道开场。',
    ],
    en: [
      'Make a 10-second punchy kinetic typography opener with high-contrast monochrome headlines and diagonal beat wipes.',
      'Build a 3D floating smartphone feature showcase where 3 crisp UI cards fan out with spring physics.',
      'Create a 15-second flash-sale countdown banner animation with flipping numerals and metallic sheen sweeps.',
      'Make an 8-second minimalist geometric line-art logo sting that snaps into a glowing brand mark.',
      'Create a 12-second podcast audiogram video with reactive neon waveforms and synced highlight captions.',
      'Make a 10-second split-screen before-and-after workflow motion clip comparing manual steps vs one-click automation.',
      'Create a 15-second warm lifestyle coffee brand reel with soft film grain, editorial serif titles, and gentle fades.',
      'Make a 10-second developer tool demo animation where terminal commands type out and morph into a live UI preview.',
      'Create a 12-second top-3 leaderboard reveal with spotlight sweeps, subtle particles, and card flips.',
      'Make an 8-second cyber glitch intro sting tailored for gaming streams or tech YouTube channels.',
    ],
  },
  design: {
    zh: [
      '设计一个精品手冲咖啡订阅品牌官网，暖米色极简杂志排版，带风味雷达图与订阅盒选择。',
      '做一个交互式 SaaS 定价计算器页面，支持拖动团队人数滑块实时切换月付/年付报价。',
      '设计一个现代深色加密/金融资产经营看板，含 4 张 KPI 指标卡、趋势折线与明细表。',
      '做一个像素小猫陪伴的每日习惯打卡网页，连续打卡 7 天解锁小猫新帽子。',
      '设计一套 6 页极简建筑设计事务所作品介绍页，大图留白、项目参数表与地图坐标。',
      '做一个面向产品经理的极简路线图看板页面，按「进行中 / 计划中 / 已上线」三栏展示并支持点赞。',
      '设计一个独立播客主页，内置底部吸底播放器、剧集时间戳目录与听众订阅入口。',
      '做一个高质感餐饮/居酒屋预约官网，深木色氛围、招牌菜品画廊和一键选桌预约弹窗。',
      '设计一套 8 页新品发布会主题演讲 PPT，极简深灰底色、每页只突出一个核心大数字。',
      '做一个极简简历与个人主页生成器，支持一键切换暗色/亮色主题并实时预览排版。',
    ],
    en: [
      'Design a warm editorial specialty coffee subscription website with flavor radar charts and roast cadence picker.',
      'Build an interactive SaaS pricing calculator page with a live seat slider and monthly/annual toggle savings.',
      'Design a sleek dark-mode SaaS revenue & retention analytics dashboard with 4 KPI cards and interactive trend chart.',
      'Build a cozy daily habit tracker web app with a pixel cat companion that unlocks new hats on 7-day streaks.',
      'Design a minimalist architecture studio showcase page with generous whitespace, specs table, and project coordinates.',
      'Build a clean public product roadmap board with In Progress, Planned, and Shipped columns plus upvote counters.',
      'Design an indie podcast website featuring a sticky audio player bar, episode chapter timestamps, and newsletter signup.',
      'Design an atmospheric modern izakaya dining website with signature dish gallery and quick table reservation modal.',
      'Create an 8-slide minimalist keynote deck where each dark-slate slide spotlights one bold metric and visual.',
      'Build a clean personal portfolio & resume builder with instant light/dark theme switching and live layout preview.',
    ],
  },
  image: {
    zh: [
      '清晨薄雾中的京都竹林小径，一束金色阳光穿过竹叶洒在青石台阶上，胶片静谧摄影。',
      '未来感透明机甲头盔微距特写，内部悬浮发光电路与细密水珠，工业设计棚拍大片。',
      '吉卜力治愈水彩风格的海边面包店，红屋顶、冒着热气的牛角包橱窗与蓝天白云。',
      '极简包豪斯几何海报设计，红黄蓝三原色撞色块、粗黑无衬线字体与微妙纸张纹理。',
      '16-bit 精致像素风魔法药水商店内部场景，货架摆满发光瓶罐，壁炉火光温暖闪烁。',
      '俯拍北欧极简早餐桌面，手工陶盘盛着无花果吐司、拿铁拉花与亚麻餐巾，柔和自然侧光。',
      '超现实主义玻璃鲸鱼在云海星空中缓缓游动，折射出极光色彩，电影级奇幻数字插画。',
      '潮流盲盒 3D 渲染角色：穿着宇航服的呆萌橘猫，磨砂 PVC 材质，柔和摄影棚三点布光。',
      '复古 80 年代蒸汽波日落海滩，棕榈树剪影、品红网格海面与巨大发光太阳。',
      '微缩移轴摄影视角下的东京涩谷十字路口，色彩鲜明如精致手工微缩模型。',
    ],
    en: [
      'Misty morning Kyoto bamboo forest path with golden sunbeams piercing onto mossy stone steps, tranquil 35mm film photography.',
      'Macro industrial-design studio shot of a translucent futuristic mech helmet with glowing internal circuitry and fine water droplets.',
      'Warm watercolor seaside bakery in Ghibli style with red tiled roof, steaming croissants in the window, and towering summer clouds.',
      'Minimalist Bauhaus geometric poster with primary red, yellow, and cobalt shapes, bold typography, and subtle paper grain.',
      'Crisp 16-bit pixel-art magic potion shop interior filled with glowing flasks, wooden shelves, and a cozy crackling hearth.',
      'Overhead Nordic minimalist breakfast table with fig toast on handmade ceramic, latte art, linen napkin, soft morning window light.',
      'Surreal translucent glass whale swimming gracefully through a starry sea of clouds, refracting aurora colors, cinematic digital art.',
      'Cute designer vinyl blind-box 3D render of a chubby orange cat in a matte pastel spacesuit, soft three-point studio lighting.',
      'Retro 1980s synthwave sunset beach with palm silhouettes, glowing magenta grid ocean, and a giant striped sun.',
      'Tilt-shift miniature photography of Tokyo Shibuya crossing at twilight, vivid colors looking like a handcrafted diorama.',
    ],
  },
  video: {
    zh: [
      '微距慢动作镜头：一滴发光液态黄金滴入平静黑曜石水面，激起丝滑对称涟漪。',
      '一镜到底穿梭于赛博朋克霓虹夜市，全息招牌闪烁、蒸汽升腾，镜头稳步向前推进。',
      '延时摄影：沙漠星空下银河缓缓划过古老岩石拱门，微风吹动前景沙砾，8K 电影质感。',
      '治愈系定格动画质感：一只毛毡小狐狸在秋日森林里踩着落叶轻轻跃过小溪。',
      '高级商业广告运镜：冰块坠入琥珀色冷萃咖啡杯中，咖啡液慢动作飞溅并旋转升腾。',
      '蒸汽朋克钟表齿轮内部微距穿行，黄铜齿轮精密咬合转动，温暖顶光洒下微尘。',
      '樱花雨中电车缓缓驶过日本海边铁道口，栏杆升起，温暖逆光与唯美焦外散景。',
      '水下电影镜头：阳光穿透澄澈碧蓝海水形成舞动光幕，一群发光银鱼环绕镜头游过。',
      '极简建筑光影延时：午后阳光缓慢移动，在白色混凝土拱廊上拉出修长几何阴影。',
      '无人机垂直俯拍视角缓慢拉升，展现秋日红黄交错的盘山公路与一辆白色敞篷车驶过。',
    ],
    en: [
      'Macro slow-motion shot of a single drop of glowing liquid gold hitting a calm obsidian water surface, creating symmetrical ripples.',
      'Continuous Steadicam glide through a bustling cyberpunk neon night market with holographic signs and rising street steam.',
      'Cinematic timelapse of the Milky Way arching across an ancient desert rock arch while soft wind ripples foreground sand.',
      'Charming stop-motion felt animation of a tiny red fox hopping across a mossy autumn forest stream among falling leaves.',
      'Luxury beverage commercial shot: crystal ice cubes plunging into amber cold-brew coffee with slow-motion swirling splash.',
      'Macro camera flythrough inside an intricate steampunk brass watch mechanism with turning gears and sunlit floating dust.',
      'Japanese coastal train gliding past a sunlit crossing in a flurry of falling cherry blossoms, warm backlight and dreamy bokeh.',
      'Underwater cinema shot of dancing sunbeams piercing turquoise water as a shimmering school of silver fish spirals past.',
      'Minimalist architectural light-and-shadow timelapse as afternoon sun sweeps geometric shadows across white concrete arches.',
      'Top-down drone pull-back revealing a winding autumn mountain road in red and gold foliage with a white convertible cruising through.',
    ],
  },
  music: {
    zh: [
      '雨夜爵士酒吧钢琴三重奏，温暖贝斯拨弦、轻柔鼓刷节奏与慵懒萨克斯独奏。',
      '清新日式 City Pop 复古舞曲，明快放克吉他扫弦、合成器铜管与夏日海风律动。',
      '史诗奇幻电影预告片管弦乐，厚重战鼓、铜管齐鸣与逐渐推向高潮的宏大合唱。',
      '轻快赛博科技感产品发布会背景音乐，干净电子节拍、晶莹琶音与克制高级感。',
      '治愈系宫崎骏风格钢琴与弦乐小品，灵动八音盒点缀，适合生活 Vlog 配乐。',
      '热血二次元动漫燃曲伴奏，高速失真电吉他 Riff、澎湃鼓点与抓耳副歌推进。',
      '冥想深空氛围环境音乐，绵长温暖合成器铺底、空灵风铃与极缓呼吸节奏。',
      '复古 90 年代 Hip-Hop 采样节拍，黑胶底噪、厚实底鼓与轻松摇摆律动。',
      '热带海岛度假感热带浩室舞曲，清脆马林巴琴旋律、轻盈排箫与阳光节拍。',
      '紧张悬疑侦探解谜背景配乐，拨弦大提琴、滴答时钟节拍与微妙神秘张力。',
    ],
    en: [
      'Rainy midnight jazz club piano trio with warm upright bass, soft brushed snare, and a smoky tenor saxophone solo.',
      'Breezy 1980s Japanese City Pop groove with bright funk guitar chords, retro synth brass, and sunny coastal energy.',
      'Epic fantasy movie trailer orchestral score with booming war drums, soaring brass, and a massive rising choir climax.',
      'Sleek modern tech keynote background track with crisp minimal electronic beats, sparkling arpeggios, and confident energy.',
      'Heartwarming Ghibli-inspired piano and strings miniature with delicate music-box accents for cozy lifestyle vlogs.',
      'High-octane anime opening instrumental with fast electric guitar riffs, driving double-kick drums, and uplifting chorus.',
      'Deep-space meditation ambient soundscape with warm evolving pads, ethereal chimes, and slow breathing texture.',
      'Classic 90s boom-bap hip-hop beat with warm vinyl crackle, punchy kick drum, and laid-back jazzy chord chops.',
      'Sun-soaked tropical house instrumental with bright marimba melodies, airy pan flute, and breezy beach rhythm.',
      'Playful mystery detective background score with pizzicato strings, subtle ticking clock pulse, and intriguing tension.',
    ],
  },
  sfx: {
    zh: [
      '魔法水晶升级成功音效，清澈空灵和弦向上绽放并伴随细碎星尘尾音。',
      '重型机甲脚步落地闷响，带金属液压缓冲声与低频震动余韵。',
      '极简 App 按钮点击微交互音效，温润木质轻敲感，干脆不刺耳。',
      '高速飞船跃迁加速呼啸声，从低频引擎轰鸣瞬间拉升至高频闪光切出。',
      '木质宝箱开启吱呀声，紧接着清脆金币倾泻与胜利小号提示音。',
      '篝火木柴噼啪燃烧环境音，偶尔夹杂远处森林夏夜虫鸣。',
      '老式机械键盘清脆敲击声，节奏均匀流畅，适合科技演示视频。',
      '水流潜入深海气泡上浮音效，从清脆入水过渡到柔和低沉水下回响。',
      '激光剑挥舞嗡鸣声，带多普勒音高变化与能量电弧噼啪声。',
      '翻动厚重古书羊皮纸页的细腻沙沙声，温暖真实的室内近场拾音。',
    ],
    en: [
      'Magical crystal level-up chime blooming upward with shimmering stardust sparkles and a clean harmonic tail.',
      'Heavy sci-fi mech footstep thud with metallic hydraulic hiss and deep sub-bass rumble.',
      'Minimalist UI button tap micro-interaction sound with a soft tactile wooden click, crisp and gentle.',
      'Hyperdrive spaceship warp whoosh ramping from deep engine hum into a bright high-frequency flash.',
      'Wooden treasure chest creaking open followed by a cascading shower of sparkling coins.',
      'Cozy campfire crackling logs ambience with gentle distant summer forest crickets.',
      'Crisp vintage mechanical keyboard typing burst with even rhythm for tech demo videos.',
      'Underwater plunge splash transitioning into rising bubbles and muffled deep-sea resonance.',
      'Plasma energy blade swing hum with smooth Doppler pitch sweep and subtle electric crackle.',
      'Close-mic gentle rustle of turning heavy parchment pages inside a quiet library.',
    ],
  },
  speech: {
    zh: [
      '「只需一句话，把脑海里的游戏、动效与网站瞬间变成可交互作品——现在就开始你的第一次创作。」',
      '「各位晚上好，欢迎来到年度创意之夜。今晚，我们将一起见证灵感如何被零门槛点亮。」',
      '「警告！前方星域检测到高能陨石带，全舰立刻启动二级护盾，准备全速突围！」',
      '「一杯好咖啡的秘密，藏在 92 度的水温、20 秒的闷蒸，以及这一刻慢下来的清晨时光里。」',
      '「如果你也曾对着空白画布发呆，别担心——点一下随机灵感，让 AI 陪你迈出第一步。」',
      '「三、二、一，引擎点火！欢迎来到霓虹赛道，今晚的漂移冠军由你来改写。」',
      '「在过去的 365 天里，我们把每一个微小的想法都打磨成光，感谢一路同行的你。」',
      '「欢迎收听深夜灵感电台，今天我们聊聊那些用一下午就做出来的惊艳独立小游戏。」',
      '「不用写一行繁琐配置，挑一个喜欢的模板，改两句话，就能拥有属于你的专属作品。」',
      '「故事的最后，小狐狸把发光的灯笼挂在树梢，整座森林都亮了起来。晚安，好梦。」',
    ],
    en: [
      'Turn one simple idea into a playable game, a motion film, or a live website—start your first creation right now.',
      'Good evening everyone, and welcome to Creator Night. Tonight, we celebrate turning imagination into reality.',
      'Warning! High-density asteroid field ahead. Engage level-two shields and prepare for full-throttle breakthrough!',
      'The secret to a great pour-over lies in 92-degree water, a patient 20-second bloom, and a quiet morning pause.',
      'Ever stared at a blank canvas wondering where to start? Tap Random Inspiration and take the first step effortlessly.',
      'Three, two, one—ignition! Welcome to the neon circuit. Tonight, the drift record is yours to break.',
      'Over the past 365 days, every tiny spark became something real. Thank you for creating along with us.',
      'Welcome to Late Night Creator Radio. Today we explore indie games built from scratch in a single afternoon.',
      'Skip the boilerplate. Pick a favorite template, tweak two words, and launch something unmistakably yours.',
      'At last, the little fox hung the glowing lantern high in the oak tree, and the whole forest softly lit up. Goodnight.',
    ],
  },
};

export function resolvePromptStarterStudio(
  modeId?: string | null,
  audioSubMode?: string | null,
): PromptStarterStudio | null {
  if (!modeId) return 'default';
  switch (modeId) {
    case 'game':
      return 'game';
    case 'motion':
      return 'motion';
    case 'design':
      return 'design';
    case 'image':
      return 'image';
    case 'video':
    case 'media':
      return 'video';
    case 'audio':
      if (audioSubMode === 'sfx') return 'sfx';
      if (audioSubMode === 'voiceover' || audioSubMode === 'speech') return 'speech';
      return 'music';
    case 'music':
      return 'music';
    case 'sfx':
      return 'sfx';
    case 'speech':
      return 'speech';
    default:
      return null;
  }
}

export function getStudioPromptStarters(
  studio: PromptStarterStudio,
  locale?: string,
): StudioPromptStarter[] {
  const isZh = (locale ?? '').toLowerCase().startsWith('zh');
  return FEATURED_CARDS[studio].map(item => ({
    id: item.id,
    coverUrl: item.coverUrl,
    label: isZh ? item.zh.label : item.en.label,
    hint: isZh ? item.zh.hint : item.en.hint,
    prompt: isZh ? item.zh.prompt : item.en.prompt,
  }));
}

export function getStudioRandomInspirations(
  studio: PromptStarterStudio,
  locale?: string,
): readonly string[] {
  const isZh = (locale ?? '').toLowerCase().startsWith('zh');
  return isZh ? RANDOM_INSPIRATIONS[studio].zh : RANDOM_INSPIRATIONS[studio].en;
}

export function pickNextRandomInspiration(
  pool: readonly string[],
  currentText: string,
  lastPrompt?: string | null,
): string | null {
  if (!pool.length) return null;
  const normalized = currentText.trim();
  const candidates = pool.filter(
    item => item.trim() !== normalized && item !== lastPrompt,
  );
  const available = candidates.length > 0 ? candidates : pool;
  const index = Math.floor(Math.random() * available.length);
  return available[index] ?? available[0] ?? null;
}

export function pickNextRandomStarter(
  starters: readonly StudioPromptStarter[],
  currentText: string,
  lastId?: string | null,
): StudioPromptStarter | null {
  if (!starters.length) return null;
  const normalized = currentText.trim();
  const candidates = starters.filter(
    item => item.id !== lastId && item.prompt.trim() !== normalized,
  );
  const pool = candidates.length > 0 ? candidates : starters;
  const index = Math.floor(Math.random() * pool.length);
  return pool[index] ?? pool[0] ?? null;
}
