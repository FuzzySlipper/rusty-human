import type { HeroicComparison, HeroicSubject, HumanModel } from '../core';

/** On-demand reference measurements. Changing shape or closing the inspector
 * releases the worker and its result so old values cannot label a new body. */
export class HeroicComparisonControl {
  readonly element = document.createElement('details');
  private readonly result = document.createElement('div');
  private worker?: Worker;

  constructor(getHuman: () => HumanModel) {
    this.element.className = 'heroic-comparison';
    const summary = document.createElement('summary');
    summary.textContent = 'Compare reference proportions';
    const actions = document.createElement('div');
    actions.className = 'pose-actions';
    for (const subject of ['warrior', 'dancer'] as const) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'ghost-button'; button.dataset.buildReference = subject;
      button.textContent = subject === 'warrior' ? 'Warrior' : 'Dancer';
      button.onclick = () => this.measure(subject, getHuman());
      actions.appendChild(button);
    }
    this.result.setAttribute('aria-live', 'polite');
    this.element.append(summary, actions, this.result);
    this.element.ontoggle = () => { if (!this.element.open) this.clear(); };
  }

  clear() {
    this.worker?.terminate();
    this.worker = undefined;
    this.result.replaceChildren();
  }

  private measure(subject: HeroicSubject, human: HumanModel) {
    this.clear();
    this.result.textContent = 'Measuring the fitted body…';
    const worker = new Worker(new URL('./heroic-worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    worker.onmessage = ({ data }: MessageEvent<HeroicComparison>) => {
      if (this.worker !== worker) return;
      this.clear();
      const table = document.createElement('table');
      table.setAttribute('aria-label', subject + ' reference comparison');
      const header = table.createTHead().insertRow();
      for (const text of ['Measurement', subject === 'warrior' ? 'Warrior' : 'Dancer', 'Body']) {
        const cell = document.createElement('th'); cell.scope = 'col'; cell.textContent = text; header.appendChild(cell);
      }
      const body = table.createTBody();
      for (const measure of data.measurements) {
        const row = body.insertRow();
        for (const text of [measure.label, measure.reference.toFixed(3), measure.generated.toFixed(3)]) row.insertCell().textContent = text;
      }
      this.result.appendChild(table);
    };
    worker.onerror = event => {
      if (this.worker !== worker) return;
      this.clear(); this.result.textContent = 'Could not measure this body. ' + event.message;
    };
    worker.postMessage({ subject, options: { params: human.params, recipe: human.anatomy.measured?.recipe } });
  }
}
