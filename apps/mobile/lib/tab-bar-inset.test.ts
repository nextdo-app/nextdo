import { tabBarColumnInset } from './tab-bar-inset';

describe('tabBarColumnInset', () => {
  it('leaves phones and narrow windows to the bar’s own edge', () => {
    expect(tabBarColumnInset(390)).toBe(0);
    expect(tabBarColumnInset(1023)).toBe(0);
  });

  it('matches the lg page padding until the content column hits its max width', () => {
    expect(tabBarColumnInset(1024)).toBe(32);
    expect(tabBarColumnInset(1200)).toBe(32);
    expect(tabBarColumnInset(1216)).toBe(32);
  });

  it('centres the items in the 1152px content column on wider windows', () => {
    expect(tabBarColumnInset(1440)).toBe(144);
    expect(tabBarColumnInset(1920)).toBe(384);
  });
});
