/**
 * Static mapping from stall ID to official/field-captured window photo keys
 * (relative to the `/media` base URL, e.g. `windows/c4/c4-01.webp`).
 *
 * Supports both:
 * - Multiple photos per stall (rendered as a swipeable/arrow carousel)
 * - Shared wide-shot photos across adjacent stalls in the same counter
 */
export const STALL_WINDOW_PHOTOS: Record<string, readonly string[]> = {
  // 呢喃小屋 (5 photos)
  'v-hut-f1-service': [
    'windows/hut/hut-01.webp',
    'windows/hut/hut-02.webp',
    'windows/hut/hut-03.webp',
    'windows/hut/hut-04.webp',
    'windows/hut/hut-05.webp',
  ],

  // 第四食堂 (13 photos)
  'v-456-f1-maijindi-w1': ['windows/c4/c4-01.webp'],
  'v-456-f1-maijindi-w2': ['windows/c4/c4-01.webp'],
  'v-456-f1-zhongyuan-w1': ['windows/c4/c4-02.webp'],
  'v-456-f1-zhongyuan-w2': ['windows/c4/c4-02.webp'],
  'v-456-f1-fujian-w1': ['windows/c4/c4-03.webp'],
  'v-456-f1-fujian-w2': ['windows/c4/c4-03.webp'],
  'v-456-f1-xiang-egang-w1': ['windows/c4/c4-04.webp'],
  'v-456-f1-xiang-egang-w2': ['windows/c4/c4-04.webp'],
  'v-456-f1-chuanyu-w1': ['windows/c4/c4-05.webp'],
  'v-456-f1-chuanyu-w2': ['windows/c4/c4-05.webp'],
  'v-456-f1-xibei-w1': ['windows/c4/c4-06.webp'],
  'v-456-f1-xibei-w2': ['windows/c4/c4-06.webp'],
  'v-456-f1-guangshi-w1': ['windows/c4/c4-07.webp'],
  'v-456-f1-guangshi-w2': ['windows/c4/c4-07.webp'],
  'v-456-f1-dongbei-w1': ['windows/c4/c4-08.webp'],
  'v-456-f1-dongbei-w2': ['windows/c4/c4-08.webp'],
  'v-456-f1-chuangyi-w1': ['windows/c4/c4-09.webp'],
  'v-456-f1-jitang-mixian-w1': ['windows/c4/c4-10.webp'],
  'v-456-f1-jitang-mixian-w2': ['windows/c4/c4-10.webp'],
  'v-456-f1-maijindi-side-w1': ['windows/c4/c4-11.webp'],
  'v-456-f1-shuijiao-huntun-w1': ['windows/c4/c4-12.webp'],
  'v-456-f1-shuijiao-huntun-w2': ['windows/c4/c4-12.webp'],
  'v-456-f1-jinling-w1': ['windows/c4/c4-13.webp'],
  'v-456-f1-jinling-w2': ['windows/c4/c4-13.webp'],

  // 第五食堂 (23 photos; dedicated menu close-up first, counter panorama second)
  'v-456-f2-shicheng-ziwei-w1': ['windows/c5/c5-03.webp', 'windows/c5/c5-01.webp'],
  'v-456-f2-shicheng-ziwei-w2': ['windows/c5/c5-02.webp', 'windows/c5/c5-01.webp'],
  'v-456-f2-jiachang-weidao-w1': ['windows/c5/c5-05.webp', 'windows/c5/c5-04.webp'],
  'v-456-f2-jiachang-weidao-w2': ['windows/c5/c5-04.webp'],
  'v-456-f2-jiachang-weidao-w3': ['windows/c5/c5-04.webp'],
  'v-456-f2-jiachang-weidao-w4': ['windows/c5/c5-06.webp', 'windows/c5/c5-04.webp'],
  'v-456-f2-xiangji-bafang-w1': ['windows/c5/c5-11.webp', 'windows/c5/c5-07.webp'],
  'v-456-f2-xiangji-bafang-w2': ['windows/c5/c5-10.webp', 'windows/c5/c5-07.webp'],
  'v-456-f2-xiangji-bafang-w3': ['windows/c5/c5-08.webp', 'windows/c5/c5-07.webp'],
  'v-456-f2-xiangji-bafang-w4': ['windows/c5/c5-09.webp', 'windows/c5/c5-07.webp'],
  'v-456-f2-qiaochu-tiandi-w1': ['windows/c5/c5-14.webp', 'windows/c5/c5-12.webp'],
  'v-456-f2-qiaochu-tiandi-w2': ['windows/c5/c5-13.webp', 'windows/c5/c5-12.webp'],
  'v-456-f2-weidao-zuofang-w1': ['windows/c5/c5-16.webp', 'windows/c5/c5-15.webp'],
  'v-456-f2-weidao-zuofang-w2': ['windows/c5/c5-17.webp', 'windows/c5/c5-15.webp'],
  'v-456-f2-nanzhou-beimian-w1': ['windows/c5/c5-20.webp', 'windows/c5/c5-18.webp'],
  'v-456-f2-nanzhou-beimian-w2': ['windows/c5/c5-19.webp', 'windows/c5/c5-18.webp'],
  'v-456-f2-shougong-shuijiao-w1': ['windows/c5/c5-21.webp'],
  'v-456-f2-shougong-shuijiao-w2': ['windows/c5/c5-21.webp'],
  'v-456-f2-wuwei-zachen-w1': ['windows/c5/c5-22.webp'],
  'v-456-f2-wuwei-zachen-w2': ['windows/c5/c5-23.webp', 'windows/c5/c5-22.webp'],
  'v-456-f2-wuwei-zachen-w3': ['windows/c5/c5-22.webp'],

  // 第六食堂 (11 photos)
  'v-456-f3-huaiyang-caipin-w1': ['windows/c6/c6-04.webp'],
  'v-456-f3-huaiyang-caipin-w2': ['windows/c6/c6-04.webp'],
  'v-456-f3-tianfu-caiyao-w1': ['windows/c6/c6-05.webp'],
  'v-456-f3-tianfu-caiyao-w2': ['windows/c6/c6-05.webp'],
  'v-456-f3-fengwei-xiaochi-w1': ['windows/c6/c6-06.webp'],
  'v-456-f3-fengwei-xiaochi-w2': ['windows/c6/c6-06.webp'],
  'v-456-f3-difang-tese-w1': ['windows/c6/c6-07.webp'],
  'v-456-f3-difang-tese-w2': ['windows/c6/c6-07.webp'],
  'v-456-f3-baibian-chuangkou-w1': ['windows/c6/c6-08.webp'],
  'v-456-f3-baibian-chuangkou-w2': ['windows/c6/c6-08.webp'],
  'v-456-f3-meishi-dangkou-w1': ['windows/c6/c6-09.webp'],
  'v-456-f3-meishi-dangkou-w2': ['windows/c6/c6-09.webp'],
  'v-456-f3-zhongshi-miandian-w1': ['windows/c6/c6-10.webp'],
  'v-456-f3-zhongshi-miandian-w2': ['windows/c6/c6-10.webp'],
  'v-456-f3-jinling-kitchen-w1': [
    'windows/c6/c6-11.webp',
    'windows/c6/c6-03.webp',
    'windows/c6/c6-01.webp',
    'windows/c6/c6-02.webp',
  ],
  'v-456-f3-jinling-kitchen-w2': [
    'windows/c6/c6-11.webp',
    'windows/c6/c6-03.webp',
    'windows/c6/c6-01.webp',
    'windows/c6/c6-02.webp',
  ],
  'v-456-f3-jinling-kitchen-w3': [
    'windows/c6/c6-11.webp',
    'windows/c6/c6-03.webp',
    'windows/c6/c6-01.webp',
    'windows/c6/c6-02.webp',
  ],

  // 第九食堂 (11 photos)
  'v-891-f3-pizza-hut-w1': ['windows/c9/c9-01.webp'],
  'v-891-f3-burger-king-w1': ['windows/c9/c9-02.webp'],
  'v-891-f3-roujiamo-w1': ['windows/c9/c9-03.webp'],
  'v-891-f3-jimingtangbao-w1': ['windows/c9/c9-04.webp'],
  'v-891-f3-dongbei-w1': ['windows/c9/c9-05.webp'],
  'v-891-f3-yue-qing-he-w1': ['windows/c9/c9-06.webp'],
  'v-891-f3-chili-pork-w1': ['windows/c9/c9-07.webp'],
  'v-891-f3-roast-goose-w1': ['windows/c9/c9-08.webp'],
  'v-891-f3-hot-dry-noodles-w1': ['windows/c9/c9-09.webp'],
  'v-891-f3-home-stir-fry-w1': ['windows/c9/c9-10.webp'],
  'v-891-f3-seafood-hotpot-w1': ['windows/c9/c9-11.webp'],

  // 第十二食堂 (17 photos; dedicated menu close-up first, section panorama second)
  'v-1112-f2-global-w1': ['windows/c12/c12-01.webp'],
  'v-1112-f2-global-w2': ['windows/c12/c12-01.webp'],
  'v-1112-f2-global-w3': ['windows/c12/c12-05.webp', 'windows/c12/c12-01.webp'],
  'v-1112-f2-global-w4': ['windows/c12/c12-01.webp'],
  'v-1112-f2-noodles-w1': ['windows/c12/c12-06.webp', 'windows/c12/c12-02.webp'],
  'v-1112-f2-noodles-w2': ['windows/c12/c12-07.webp', 'windows/c12/c12-02.webp'],
  'v-1112-f2-noodles-w3': ['windows/c12/c12-08.webp', 'windows/c12/c12-02.webp'],
  'v-1112-f2-noodles-w4': ['windows/c12/c12-09.webp', 'windows/c12/c12-02.webp'],
  'v-1112-f2-rice-w1': ['windows/c12/c12-10.webp', 'windows/c12/c12-03.webp'],
  'v-1112-f2-rice-w2': ['windows/c12/c12-11.webp', 'windows/c12/c12-03.webp'],
  'v-1112-f2-rice-w3': ['windows/c12/c12-12.webp', 'windows/c12/c12-03.webp'],
  'v-1112-f2-rice-w4': ['windows/c12/c12-13.webp', 'windows/c12/c12-03.webp'],
  'v-1112-f2-regional-w1': ['windows/c12/c12-14.webp', 'windows/c12/c12-04.webp'],
  'v-1112-f2-regional-w2': ['windows/c12/c12-15.webp', 'windows/c12/c12-04.webp'],
  'v-1112-f2-regional-w3': ['windows/c12/c12-16.webp', 'windows/c12/c12-04.webp'],
  'v-1112-f2-regional-w4': ['windows/c12/c12-17.webp', 'windows/c12/c12-04.webp'],

  // 教工食堂 (17 photos: 7 numbered windows + north abstract buffet area)
  'v-10-f2-window-1-w1': ['windows/faculty/faculty-07.webp'],
  'v-10-f2-window-2-w1': ['windows/faculty/faculty-08.webp', 'windows/faculty/faculty-12.webp'],
  'v-10-f2-window-3-w1': ['windows/faculty/faculty-01.webp', 'windows/faculty/faculty-05.webp'],
  'v-10-f2-window-4-w1': ['windows/faculty/faculty-02.webp', 'windows/faculty/faculty-06.webp'],
  'v-10-f2-window-5-w1': ['windows/faculty/faculty-09.webp', 'windows/faculty/faculty-04.webp'],
  'v-10-f2-window-6-w1': ['windows/faculty/faculty-10.webp'],
  'v-10-f2-window-7-w1': ['windows/faculty/faculty-11.webp', 'windows/faculty/faculty-03.webp'],
  'v-10-f2-buffet': [
    'windows/faculty/faculty-17.webp',
    'windows/faculty/faculty-13.webp',
    'windows/faculty/faculty-14.webp',
    'windows/faculty/faculty-15.webp',
    'windows/faculty/faculty-16.webp',
  ],

  // 民族食堂 (7 photos)
  'v-891-f1-lanzhou-w1': ['windows/minzu/minzu-05.webp', 'windows/minzu/minzu-01.webp'],
  'v-891-f1-lanzhou-w2': ['windows/minzu/minzu-06.webp', 'windows/minzu/minzu-01.webp'],
  'v-891-f1-paidang-w1': ['windows/minzu/minzu-04.webp'],
  'v-891-f1-paidang-w2': ['windows/minzu/minzu-04.webp'],
  'v-891-f1-paidang-w3': ['windows/minzu/minzu-04.webp'],
  'v-891-f1-minzu-w1': ['windows/minzu/minzu-03.webp'],
  'v-891-f1-minzu-w2': ['windows/minzu/minzu-03.webp'],
  'v-891-f1-bianchui-w1': ['windows/minzu/minzu-07.webp', 'windows/minzu/minzu-02.webp'],
  'v-891-f1-bianchui-w2': ['windows/minzu/minzu-02.webp'],
  'v-891-f1-bianchui-w3': ['windows/minzu/minzu-02.webp'],

  // 第八食堂 (9 photos)
  'v-891-f2-lu-shui-w1': ['windows/c8/c8-04.webp'],
  'v-891-f2-lu-shui-w2': ['windows/c8/c8-04.webp'],
  'v-891-f2-te-se-w2': ['windows/c8/c8-05.webp', 'windows/c8/c8-08.webp', 'windows/c8/c8-09.webp'],
  'v-891-f2-wei-dao-w1': ['windows/c8/c8-01.webp'],
  'v-891-f2-wei-dao-w2': ['windows/c8/c8-01.webp'],
  'v-891-f2-zhu-shi-w2': ['windows/c8/c8-06.webp'],
  'v-891-f2-tie-ban-w1': ['windows/c8/c8-07.webp'],
  'v-891-f2-tie-ban-w2': ['windows/c8/c8-07.webp'],
  'v-891-f2-mian-fang-w2': ['windows/c8/c8-03.webp'],
  'v-891-f2-mei-shi-w1': ['windows/c8/c8-02.webp'],
  'v-891-f2-mei-shi-w2': ['windows/c8/c8-02.webp'],

  // 第十食堂 (6 photos)
  'v-10-f1-photo-4-w1': ['windows/c10/c10-01.webp'],
  'v-10-f1-photo-4-w2': ['windows/c10/c10-01.webp'],
  'v-10-f1-photo-5-w1': ['windows/c10/c10-02.webp'],
  'v-10-f1-photo-5-w2': ['windows/c10/c10-02.webp'],
  'v-10-f1-photo-6-w1': ['windows/c10/c10-03.webp'],
  'v-10-f1-photo-6-w2': ['windows/c10/c10-03.webp'],
  'v-10-f1-photo-7-w1': ['windows/c10/c10-04.webp'],
  'v-10-f1-photo-7-w2': ['windows/c10/c10-04.webp'],
  'v-10-f1-photo-8-w1': ['windows/c10/c10-05.webp'],
  'v-10-f1-photo-8-w2': ['windows/c10/c10-05.webp'],
  'v-10-f1-photo-9-w1': ['windows/c10/c10-06.webp'],
};

export function getStallPhotoKeys(
  stallId: string,
  photoKey: string | null,
  photoKeys?: readonly string[],
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const add = (key: string | null | undefined) => {
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push(key);
  };
  if (photoKeys) {
    for (const key of photoKeys) add(key);
  }
  const mapped = STALL_WINDOW_PHOTOS[stallId];
  if (mapped) {
    for (const key of mapped) add(key);
  }
  add(photoKey);
  return result;
}
