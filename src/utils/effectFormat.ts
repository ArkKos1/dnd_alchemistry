import type { CustomEffectDefinition, PotionEffectResult } from '../types/alchemy.ts';

export function formatEffectText(
  effect: Pick<CustomEffectDefinition, 'shortDesc' | 'effectTemplate' | 'levelDescriptions'>,
  level: number
): string {
  const idx = Math.max(0, Math.min(4, Math.round(level) - 1));
  const lvlValue = (effect.levelDescriptions?.[idx] ?? '').trim();
  const template = (effect.effectTemplate ?? '').trim();

  if (template) {
    if (/\/lvl\//i.test(template)) {
      return template.replace(/\/lvl\//gi, lvlValue || `Ур. ${level}`);
    }
    return lvlValue ? `${template} (${lvlValue})` : template;
  }

  return lvlValue || (effect.shortDesc ?? '').trim() || `Ур. ${level}`;
}

export function resolvePotionEffectDisplay(
  eff: PotionEffectResult,
  effectsCatalog?: Record<string, CustomEffectDefinition>
): { shortDesc: string; effectText: string } {
  const live = effectsCatalog?.[eff.effectId];
  if (live) {
    return {
      shortDesc: (live.shortDesc ?? '').trim(),
      effectText: formatEffectText(live, eff.level),
    };
  }
  return {
    shortDesc: (eff.shortDesc ?? '').trim(),
    effectText: (eff.description ?? '').trim(),
  };
}
