import { describe, expect, it } from 'vitest';

import {
  convertQuantity,
  getPackagingSuspicionFactors,
  parseSpecConversionEdges,
} from './unitConversion';

describe('unitConversion', () => {
  it('converts universal mass and volume units including 斤/克/Kg/L/ml', () => {
    expect(convertQuantity(2, '斤', 'g').value).toBe(1000);
    expect(convertQuantity(1.5, 'Kg', '克').value).toBe(1500);
    expect(convertQuantity(500, '克', 'g').value).toBe(500);
    expect(convertQuantity(250, 'g', '斤').value).toBe(0.5);
    expect(convertQuantity(1.5, 'L', 'ml').value).toBe(1500);
    expect(convertQuantity(500, '毫升', '升').value).toBe(0.5);
  });

  it('converts using StoreHub real product specs (simple, chained, parenthetical, implicit)', () => {
    // 蓝莓: 125g/盒, arrived 2 斤 -> 1000g -> 8 盒
    expect(convertQuantity(2, '斤', '盒', '125g/盒').value).toBe(8);
    expect(convertQuantity(250, 'g', '盒', '125g/盒').value).toBe(2);

    // 柠檬: 99g/个, arrived 10 个, count_unit 克 -> 990 克
    expect(convertQuantity(10, '个', '克', '99g/个').value).toBe(990);

    // 垃圾袋: 100个/包, arrived 200 个 -> 2 包
    expect(convertQuantity(200, '个', '包', '100个/包').value).toBe(2);

    // 吾岛黑巧: 15g×30包/袋×10袋/箱 -> 1袋 = 450g, 1箱 = 10袋
    expect(convertQuantity(900, 'g', '袋', '15g×30包/袋×10袋/箱').value).toBe(2);
    expect(convertQuantity(2, '箱', '袋', '15g×30包/袋×10袋/箱').value).toBe(20);

    // 成品-黄芪当归血糯米酒酿精华: 20g×10包/盒 -> 1盒 = 200g
    expect(convertQuantity(1000, 'g', '盒', '20g×10包/盒').value).toBe(5);

    // Parenthetical container spec: 袋(1000g), 瓶(650g)
    expect(convertQuantity(2, 'kg', '袋', '袋(1000g)').value).toBe(2);
    expect(convertQuantity(1.3, 'kg', '瓶', '瓶(650g)').value).toBe(2);

    // Parenthetical outer + inner with piece synonym 只/个: 200只/箱（25个/捆×8捆）
    expect(convertQuantity(1, '箱', '捆', '200只/箱（25个/捆×8捆）').value).toBe(8);

    // Implicit single scalar: 5000ml with count_unit 瓶
    expect(convertQuantity(2.5, 'L', '瓶', '5000ml').value).toBe(0.5);

    // Must NOT treat `500克` as `1g = 500克` when count_unit is `g`!
    expect(convertQuantity(100, 'g', 'g', '500克').value).toBe(100);
    expect(parseSpecConversionEdges('500克', 'g')).toEqual([]);

    // Must ignore physical dimensions like `50×30mm` while keeping packaging ratio `1250张/卷×48卷/箱`
    expect(convertQuantity(1, '箱', '卷', '50×30mm，1250张/卷×48卷/箱').value).toBe(48);
  });

  it('unwraps dirty legacy arrival units such as 5222g, 1盒, 4瓶, 1千克/盒', () => {
    // 蜜瓜: qty 1, unit 5222g -> 5222 g
    expect(convertQuantity(1, '5222g', 'g', '无').value).toBe(5222);
    // 树莓: qty 1, unit 1盒 -> 1 盒
    expect(convertQuantity(1, '1盒', '盒', '125g/盒').value).toBe(1);
    // 黑糖糖浆: qty 1, unit 4瓶 -> 4 瓶
    expect(convertQuantity(1, '4瓶', '瓶', '500g/瓶').value).toBe(4);
    // 七鲜牛奶: qty 48, unit 1千克/盒, spec 1Kg/瓶, count_unit 瓶 -> 48 瓶
    expect(convertQuantity(48, '1千克/盒', '瓶', '1Kg/瓶').value).toBe(48);
  });

  it('explicitly refuses unconvertible unit pairs instead of fabricating wrong numbers', () => {
    const result = convertQuantity(3, '罐', '袋', '1kg/袋×10袋/箱');
    expect(result.converted).toBe(false);
    expect(result.value).toBeNull();
  });

  it('extracts plausible packaging suspicion factors for unit mix-up detection', () => {
    const factors = getPackagingSuspicionFactors('500g/袋×20袋/箱', '袋');
    expect(factors.some((item) => item.factor === 500)).toBe(true);
    expect(factors.some((item) => Math.abs(item.factor - 0.05) < 0.001)).toBe(true);
  });
});
