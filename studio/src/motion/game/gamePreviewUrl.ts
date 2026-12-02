import repositoryMedia from '../../../../repository-media.json';

const previewDirectory = 'library/game-previews/';
const hostedPreviews = new Map(repositoryMedia.files.filter(file => file.path.startsWith(previewDirectory)).map(file => [file.path, file.url]));
const draftPreviews = new Set(Object.keys(import.meta.glob('../../../../library/game-previews/*.mp4')));

export function gamePreviewUrl(id: string) {
  const filename = `${id}.mp4`;
  const path = previewDirectory + filename;
  return hostedPreviews.get(path) ?? (draftPreviews.has(`../../../../${path}`) ? `/game-preview-drafts/${filename}` : undefined);
}
