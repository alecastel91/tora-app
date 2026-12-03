import React from 'react';
import { useLanguage } from '../../contexts/LanguageContext';

/**
 * The button under a Monthly or Yearly plan card. The plan running is inert,
 * and so is Monthly under a running Yearly; otherwise it opens the checkout
 * for `plan`. `label` replaces the choose / upgrade wording (a switch from
 * another kind of plan). `locked`: the account cannot buy here.
 */
const PlanCta = ({ plan, hasMonthly, hasYearly, locked = false, label, className = '', onSelect }) => {
  const { t } = useLanguage();
  const cls = `btn ${plan === 'yearly' ? 'btn-primary' : 'btn-outline'}${className ? ` ${className}` : ''}`;
  if (plan === 'yearly' ? hasYearly : hasMonthly) return <button className={cls} disabled>{t('premium.currentPlan')}</button>;
  if (plan === 'monthly' && hasYearly) return <button className={cls} disabled>{t('premium.onYearlyAlready')}</button>;
  const choose = plan === 'monthly' ? 'premium.chooseMonthly' : hasMonthly ? 'premium.upgradeToYearly' : 'premium.chooseYearly';
  return <button className={cls} disabled={locked} onClick={() => onSelect(plan)}>{label || t(choose)}</button>;
};

export default PlanCta;
