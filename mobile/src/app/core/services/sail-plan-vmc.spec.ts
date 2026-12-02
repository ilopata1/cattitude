import { sailPlanVmcFailures } from './sail-plan-vmc.check';

describe('Sail plan VMC', () => {
  it('reads the sail plan at the best VMC angle to the next mark', () => {
    expect(sailPlanVmcFailures()).toEqual([]);
  });
});
