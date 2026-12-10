import { describe, expect, it } from 'vitest';
import { buildEventRulesDisplay, resolveSelectedRules } from './resolve-rules';
import type { RuleCatalogRule } from './types';

const RULE_ID = '11111111-1111-4111-8111-111111111111';
const CAT_ID = '22222222-2222-4222-8222-222222222222';

const ageRule: RuleCatalogRule = {
  id: RULE_ID,
  slug: 'yas-siniri',
  categoryId: CAT_ID,
  categorySlug: 'giris',
  subcategory: null,
  titleTr: 'Yaş sınırı',
  titleEn: 'Age limit',
  descriptionTr: 'Girişte kimlik kontrolü yapılabilir.',
  descriptionEn: 'ID may be checked at entry.',
  icon: null,
  sortOrder: 1,
  eventTypes: [],
  isDefault: false,
  isRecommended: true,
  requiresParameter: true,
  parameterType: 'age_limit',
  parameterOptions: null
};
const rules = new Map([[RULE_ID, ageRule]]);
const cats = new Map([[CAT_ID, { slug: 'giris', icon: 'id', titleTr: 'Giriş', titleEn: 'Entry' }]]);

describe('etkinlik kuralları — yaş sınırı', () => {
  it('seçilen yaş sınırı etiketiyle gösterilir', () => {
    const [item] = resolveSelectedRules([{ ruleId: RULE_ID, parameterValue: '18+' }], rules, cats);
    expect(item.parameterLabel).toBe('18 yaş ve üzeri');
    expect(item.displayText).toBe('Yaş sınırı: 18 yaş ve üzeri. Girişte kimlik kontrolü yapılabilir.');
  });

  it('etkinlik sayfası düz metnine yaş sınırı girer', () => {
    const display = buildEventRulesDisplay([{ ruleId: RULE_ID, parameterValue: '16+' }], [], [], rules, cats);
    expect(display.flatRulesText).toContain('16 yaş ve üzeri');
  });

  it('katalogda olmayan kural sessizce atlanır', () => {
    expect(resolveSelectedRules([{ ruleId: 'yok', parameterValue: '18+' }], rules, cats)).toEqual([]);
  });
});
