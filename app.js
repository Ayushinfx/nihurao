const form = document.querySelector('#predict-form');
const result = document.querySelector('#result');
const fields = {
  attendance: document.querySelector('#attendance'),
  study: document.querySelector('#study'),
  previous: document.querySelector('#previous'),
  support: document.querySelector('#support'),
};

function syncRange(numberInput, rangeInput) {
  const update = (source, target) => {
    const min = Number(target.min);
    const max = Number(target.max);
    const value = Math.max(min, Math.min(max, Number(source.value) || min));
    target.value = value;
    target.style.setProperty('--progress', `${((value - min) / (max - min)) * 100}%`);
  };
  numberInput.addEventListener('input', () => update(numberInput, rangeInput));
  rangeInput.addEventListener('input', () => update(rangeInput, numberInput));
  update(numberInput, rangeInput);
}

syncRange(fields.attendance, document.querySelector('#attendance-range'));
syncRange(fields.study, document.querySelector('#study-range'));

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;

  const attendance = Math.min(30, Math.max(0, Number(fields.attendance.value)));
  const study = Math.min(40, Math.max(0, Number(fields.study.value)));
  const previous = Math.min(100, Math.max(0, Number(fields.previous.value)));
  const supportBoost = { limited: 0, some: 2, regular: 4 }[fields.support.value];
  const attendanceBoost = (attendance / 30) * 14;
  const studyBoost = Math.min(study, 20) * 0.55;
  const estimate = Math.round(Math.min(98, Math.max(20, previous * 0.72 + attendanceBoost + studyBoost + supportBoost)));

  document.querySelector('#result-number').textContent = estimate;
  document.querySelector('#result-copy').textContent = attendance >= 25
    ? 'Steady attendance is building a great foundation.'
    : study >= 12
      ? 'Dedicated study time is adding up to real progress.'
      : 'A small check-in could help uncover the next bright spot.';
  result.hidden = false;
  result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

document.querySelector('#close-result').addEventListener('click', () => {
  result.hidden = true;
});
