import { IconButton } from 'open-design-ui/icon-button';
import { Slider } from 'open-design-ui/slider';
import { useEffect, useState } from 'react';
import { Popover } from '../components/ui/Popover';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';

export function GamePreviewAudioControl({ muted, volume, onToggleMute, onChangeVolume }: {
  muted: boolean;
  volume: number;
  onToggleMute: () => void;
  onChangeVolume: (volume: number) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const silent = muted || volume <= 0.001;
  const percent = silent ? 0 : Math.round(volume * 100);
  const muteLabel = t(silent ? 'Unmute audio' : 'Mute audio');
  const audioIcon = silent ? 'volume-mute-line' : volume >= 0.5 ? 'volume-up-line' : 'volume-down-line';
  const changePercent = (next: number) => onChangeVolume(next / 100);

  useEffect(() => {
    if (!open) return;
    const dismiss = () => setOpen(false);
    window.addEventListener('blur', dismiss);
    return () => window.removeEventListener('blur', dismiss);
  }, [open]);

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      openOnHover
      side="bottom"
      align="start"
      initialFocus={false}
      aria-label={t('Preview volume')}
      className="om-sa-game-audio-popover"
      trigger={
        <IconButton
          variant="ghost"
          className="motion-icon-button om-sa-game-audio-btn"
          data-muted={silent || undefined}
          aria-label={muteLabel}
          aria-pressed={silent}
          onClick={onToggleMute}
          icon={<RemixIcon name={audioIcon} size={15} />}
        />
      }
    >
      <div className="om-sa-game-audio-controls">
        <IconButton
          variant="ghost"
          className="motion-icon-button om-sa-game-audio-inner-btn"
          data-muted={silent || undefined}
          aria-label={muteLabel}
          aria-pressed={silent}
          onClick={onToggleMute}
          icon={<RemixIcon name={audioIcon} size={14} />}
        />
        <Slider
          label={t('Preview volume')}
          min={0}
          max={100}
          step={1}
          value={percent}
          onPreview={changePercent}
          onCommit={changePercent}
          className="om-sa-game-audio-slider"
        />
        <span className="om-sa-game-audio-pct">{percent}%</span>
      </div>
    </Popover>
  );
}
