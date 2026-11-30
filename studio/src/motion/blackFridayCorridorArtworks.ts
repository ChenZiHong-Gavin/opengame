import gptHeroHd from './model-hubs/gpt-image-2-6/hero.webp';
import seedanceHeroHd from './model-hubs/seedance-2-5/hero.webp?no-inline';
import glassSculptureHd from './scene-art/studio-glass-sculpture.avif';
import lightShadowProductHd from './model-hubs/gpt-image-2-6/light-shadow-product.avif';
import retroPrintPosterHd from './model-hubs/gpt-image-2-6/retro-print-poster.avif';
import surreal3dPosterHd from './model-hubs/gpt-image-2-6/surreal-3d-poster.avif';

const OPENMOTION_MEDIA_BASE = 'https://releases.open-design.ai/open-motion/media/sha256/';

const hubPosterUrl = (sha256: string): string => `${OPENMOTION_MEDIA_BASE}${sha256}.webp`;

/**
 * Compact curated pool of 24 lightweight AVIF/WebP artworks sourced strictly from
 * the GPT Image 2.0 (`gpt-image-2-6`) and Seedance 2.5 (`seedance-2-5`) multimodal
 * hubs (6 bundled local hub covers + 18 content-addressed showcase WebP posters on
 * `releases.open-design.ai`). Bundled hub covers sit first so foreground rings
 * paint immediately while keeping `ExploreStudios` decoupled from `curatedCases.ts`.
 */
export const BLACK_FRIDAY_CORRIDOR_ARTWORKS: readonly string[] = [
  gptHeroHd,
  seedanceHeroHd,
  glassSculptureHd,
  hubPosterUrl('dc28d38eddc73462dc395b280131bdc0acccc9e9f62d1339061ca9af71d77d45'), // hub-sd-1
  lightShadowProductHd,
  hubPosterUrl('5c04fbffbfc49c38e2c18de91d008e8c300346e3c5a7fc4915f2e3fa723cf9ab'), // hub-sd-2
  surreal3dPosterHd,
  hubPosterUrl('0e3e5cf5b6f3cc10cd1b2a1e38fbd2df061971f2878999766c111d0c84d12bfe'), // hub-sd-3
  retroPrintPosterHd,
  hubPosterUrl('37f801281c5c2cfb81d99dbdc5ed7447359081770e7748ebe893cd2c78bbf9cd'), // hub-sd-6
  hubPosterUrl('c52263abd682881050b177d32fa0c3b284ad00c1f0d1e7580bc7fdab5f4e57f7'), // hub-gi-2
  hubPosterUrl('3bc618d9a2e0ec70c16917ced03bc5f9cc1084ef92fe069530dcb55d23b3e938'), // hub-sd-7
  hubPosterUrl('cb47bd72d4a8d69be2e61516e66f6c1b6e240808b96ecad23fdc1b117f5bc81b'), // hub-gi-3
  hubPosterUrl('38aad3794cbc6748ef76608b0656c61a0b83536255532d9566cb92a2228fba0d'), // hub-sd-10
  hubPosterUrl('7fb71233b9d1a1c17b66309e845ffdc094dace39a1ed83760bfc09939cd697bb'), // hub-gi-4
  hubPosterUrl('677bfff522e54d1f6fbe938cfedcf72c0786e77caf1437b5821d173a7f5e6729'), // hub-sd-14
  hubPosterUrl('e1eb2fcc62cdd5826b4efe0d7f848be1d16e5581f4f02663e1669de3adeceb43'), // hub-gi-5
  hubPosterUrl('57a3061fb9938afcc0502be7939e09d0ee6e6feeff060de3215ea001dc8d415a'), // hub-sd-17
  hubPosterUrl('93982ce5a166fad566fdbfc8ef24c2794e858adc2dc93bacdf721dcf99483758'), // hub-gi-8
  hubPosterUrl('f68da95f71db8c7dc8b56a568393842e3a995a0cd3bc69a9f0c409f349a0e107'), // hub-sd-20
  hubPosterUrl('ad878988d169432df3bf29b1a53545e3fc0a14922666c83c7616c7ac964ae551'), // hub-gi-11
  hubPosterUrl('a5b5044d8a12b97ce1d0e034f0da1e6c588713500e6a8e5bf6902ad9de285f60'), // hub-sd-22
  hubPosterUrl('62504dd28eb1805e678cc2a498e5ea3cd2fb0f9e1a7fedf812257e36df6b8ec9'), // hub-gi-15
  hubPosterUrl('86ffba06ef2bd8b1cdbe536db51cce3e09f8e7a9fde6dbc3335d30c9dc43a288'), // hub-sd-23
];
