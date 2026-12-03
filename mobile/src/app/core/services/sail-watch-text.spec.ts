import { sailWatchTextFailures } from './sail-watch-text.check';

describe('Sail watch notification text', () => {
  it('states agreeing windows once and dissenters separately', () => {
    expect(sailWatchTextFailures()).toEqual([]);
  });
});
