import { tackAdvisorFailures } from './tack-advisor.check';

describe('tack and gybe advisor', () => {
  it('advises the other tack only when it makes enough more VMC', () => {
    expect(tackAdvisorFailures()).toEqual([]);
  });
});
