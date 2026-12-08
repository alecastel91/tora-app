// Enter that submits, not the Enter confirming a Japanese/Chinese/Korean word:
// Safari ends the composition before that keydown, so isComposing is already
// false there and only keyCode 229 tells.
export const isSubmitEnter = (e) => e.key === 'Enter' && !e.nativeEvent?.isComposing && e.keyCode !== 229;
