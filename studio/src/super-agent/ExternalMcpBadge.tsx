import { describeExternalMcpOrigin, type ExternalMcpOrigin } from '../../../shared/external-mcp-origin';
import { RemixIcon } from '../icons/RemixIcons';
import { ProviderAvatar } from '../motion/settingsPrimitives';

export function ExternalMcpBadge({
  origin,
  size = 'sm',
  title,
}: {
  origin?: ExternalMcpOrigin | null;
  size?: 'xs' | 'sm' | 'md';
  title?: string;
}) {
  const { brandId, label } = describeExternalMcpOrigin(origin);
  const iconSize = size === 'md' ? 16 : size === 'xs' ? 11 : 13;

  return (
    <span
      className="om-sa-external-origin-mark"
      data-size={size}
      data-brand={brandId ?? 'mcp'}
      title={title}
      aria-hidden="true"
    >
      {brandId ? (
        <ProviderAvatar name={label} provider={{ id: brandId, custom: false }} preferMark />
      ) : (
        <RemixIcon name="plug-line" size={iconSize} />
      )}
    </span>
  );
}
