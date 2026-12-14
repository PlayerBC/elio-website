export const INSULATED_BAG_QUESTION_ID = 'insulated-bag';

export function insulatedBagQuestion(surchargeCents = 0) {
  return {
    id: INSULATED_BAG_QUESTION_ID,
    label: 'Add an insulated bag with ice?',
    required_count: 1,
    choices: [
      { id: 'no', label: 'No · Paper bag only', surcharge_cents: 0, active: true },
      { id: 'yes', label: 'Yes · Insulated bag + ice (recommended for long trips)', surcharge_cents: surchargeCents, active: true }
    ]
  };
}

export function boxQuestions(product) {
  return product?.box_questions ?? (product?.option_groups || []).filter(group => group.id !== 'flavors' && group.required_count === 1);
}

export function validBoxAnswers(questions, selections = {}) {
  const answers = {};
  for (const question of questions) {
    const selected = question.choices.find(choice => choice.active !== false && selections[question.id]?.[choice.id] === 1);
    if (selected) answers[question.id] = {[selected.id]: 1};
  }
  return answers;
}

export function boxQuestionFields(questions, selections, {esc, money, storefront=false}) {
  // Leave the owner's text intact. A recommendation after the question is
  // secondary text on storefront cards. Staff keep the existing POS layout.
  const prompt = label => {
    if (!storefront) return esc(label) + ' <small>Choose one</small>';
    const split = label.match(/^(.+?\?)\s+([\s\S]+)$/);
    const text = split ? esc(split[1]) + '<span class="box-recommendation">' + esc(split[2]) + '</span>' : esc(label);
    return text + ' <small class="sr-only">Choose one</small>';
  };
  return questions.map(question => `<fieldset class="option-group box-question">
    <legend>${prompt(question.label)}</legend>
    ${question.choices.filter(choice => choice.active !== false).map(choice => `<label class="box-answer">
      <input type="radio" required name="box-question-${esc(question.id)}" data-group="${esc(question.id)}" data-choice="${esc(choice.id)}" value="${esc(choice.id)}" ${selections[question.id]?.[choice.id] === 1 ? 'checked' : ''}>
      <span>${esc(choice.label)}</span>${choice.surcharge_cents ? '<small>+' + esc(money(choice.surcharge_cents)) + '</small>' : ''}
    </label>`).join('')}
  </fieldset>`).join('');
}
