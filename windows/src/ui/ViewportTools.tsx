import { createContext, useContext } from 'react';
import { ToolbarButton } from './inspector/ToolbarControls';
import { Crop, Move } from 'lucide-react';
import { t } from '../i18n';

export type ViewportTool = 'transform' | 'crop' | null;
type Controls = {
  value: ViewportTool;
  onChange: (value: ViewportTool) => void;
  disabled?: boolean;
};
export const ViewportContext = createContext<Controls | null>(null);

export function InspectorViewportTools({ crop = false }: { crop?: boolean }) {
  const tools = useContext(ViewportContext);
  return tools ? <ViewportTools {...tools} inline crop={crop} /> : null;
}

export default function ViewportTools({
  value, onChange, disabled = false, inline = false, crop = true,
}: Controls & { inline?: boolean; crop?: boolean }) {
  const buttons = [['transform', Move, '变换编辑'], ['crop', Crop, '裁剪']] as const;
  return (
    <div className={inline ? "viewport-inline insp-modern" : "viewport-tools insp-modern"}
      role="toolbar" aria-label={t('视口编辑工具')} aria-orientation={inline ? "horizontal" : "vertical"}>
      {buttons.map(([id, icon, label]) => (id !== 'crop' || crop) && (
        <ToolbarButton key={id} icon={icon} ariaLabel={t(label)} active={value === id}
          disabled={disabled} onClick={() => onChange(value === id ? null : id)} />
      ))}
    </div>
  );
}
