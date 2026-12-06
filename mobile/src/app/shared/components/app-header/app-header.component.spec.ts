import { Location } from '@angular/common';
import { NavController } from '@ionic/angular';
import { AppHeaderComponent } from './app-header.component';

describe('AppHeaderComponent back', () => {
  const backOptions = { animated: true, animationDirection: 'back' as const };

  function setup(hasPrevious: boolean) {
    const navigateBack = jasmine.createSpy('navigateBack').and.resolveTo(true);
    const historyBack = jasmine.createSpy('historyBack');
    const tabs = jasmine.createSpy('tabs').and.callFake((...segments: string[]) => ['/v', 'cattitude', 'tabs', ...segments]);
    const header = new AppHeaderComponent(
      {} as never,
      { view: () => 'guest' } as never,
      { open$: { subscribe: () => ({ unsubscribe: () => undefined }) } } as never,
      {} as never,
      { tabs } as never,
      { back: historyBack } as unknown as Location,
      { lastSuccessfulNavigation: hasPrevious ? { previousNavigation: {} } : null } as never,
      {} as never,
      { navigateBack } as unknown as NavController,
    );
    return { header, navigateBack, historyBack, tabs };
  }

  it('opens the declared parent instead of browser history', () => {
    const { header, navigateBack, historyBack } = setup(true);
    header.backTo = 'more';

    header.onBack();

    expect(historyBack).not.toHaveBeenCalled();
    expect(navigateBack).toHaveBeenCalledOnceWith(['/v', 'cattitude', 'tabs', 'more'], backOptions);
  });

  it('opens a nested parent such as settings', () => {
    const { header, navigateBack } = setup(true);
    header.backTo = 'more/settings';

    header.onBack();

    expect(navigateBack).toHaveBeenCalledOnceWith(
      ['/v', 'cattitude', 'tabs', 'more', 'settings'],
      backOptions,
    );
  });

  it('opens the parent when this page was the first screen', () => {
    const { header, navigateBack, historyBack } = setup(false);
    header.backTo = 'more';

    header.onBack();

    expect(historyBack).not.toHaveBeenCalled();
    expect(navigateBack).toHaveBeenCalledOnceWith(['/v', 'cattitude', 'tabs', 'more'], backOptions);
  });

  it('uses a page handler instead of navigating', () => {
    const { header, navigateBack, historyBack } = setup(true);
    const handled = jasmine.createSpy('handled');
    header.backTo = 'more';
    header.back.subscribe(handled);

    header.onBack();

    expect(handled).toHaveBeenCalledTimes(1);
    expect(navigateBack).not.toHaveBeenCalled();
    expect(historyBack).not.toHaveBeenCalled();
  });

  it('uses browser history only when no parent is declared', () => {
    const { header, navigateBack, historyBack } = setup(true);

    header.onBack();

    expect(navigateBack).not.toHaveBeenCalled();
    expect(historyBack).toHaveBeenCalledOnceWith();
  });
});
