import type { MediaCrop } from '../model';
import { t } from '../i18n';
import { InspectorButton, SliderField } from './inspector';

export const fullMediaCrop: MediaCrop = { x: 0, y: 0, width: 1, height: 1 };

/** Values are normalized to the original media; edits never alter that file. */
export function MediaCropControls({
  value,
  onChange,
}: {
  value?: MediaCrop;
  onChange: (crop: MediaCrop) => void;
}) {
  const crop = { ...fullMediaCrop, ...value };
  return (
    <section className="media-crop-controls" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <h3>{t('素材裁剪')}</h3>
      {(['x', 'y', 'width', 'height'] as const).map((key, i) => (
        <SliderField
          key={key}
          label={t(['裁剪左侧', '裁剪顶部', '裁剪宽度', '裁剪高度'][i])}
          value={crop[key]}
          format="percent"
          displayScale={100}
          step={0.01}
          min={i < 2 ? 0 : 0.01}
          max={
            key === 'x'
              ? 1 - crop.width
              : key === 'y'
                ? 1 - crop.height
                : key === 'width'
                  ? 1 - crop.x
                  : 1 - crop.y
          }
          defaultValue={i < 2 ? 0 : 1}
          onChange={(v) => onChange({ ...crop, [key]: v })}
        />
      ))}
      <InspectorButton fullWidth size="sm" variant="secondary" onClick={() => onChange({ ...fullMediaCrop })}>
        {t('重置裁剪')}
      </InspectorButton>
    </section>
  );
}
