export const robotPresets = {
  spark: '通用', headset: '客服', search: '研究', pen: '写作', image: '图像', layout: '复核',
} as const

export const robotPalettes = { mint: '松绿', ocean: '雾蓝', coral: '珊瑚', iris: '鸢尾', honey: '蜂蜜', teal: '湖青' } as const
export const robotBodies = { capsule: '胶囊', round: '圆头', square: '方脸' } as const
export const robotFaces = { dots: '圆眼', bars: '方眼', lens: '镜头' } as const
export const robotAccessories = { aerial: '天线', headset: '耳麦', crest: '顶冠', none: '无配件' } as const

export interface RobotLook {
  palette: keyof typeof robotPalettes
  body: keyof typeof robotBodies
  face: keyof typeof robotFaces
  accessory: keyof typeof robotAccessories
}

const looks: Record<string, RobotLook> = {
  spark: { palette: 'mint', body: 'capsule', face: 'dots', accessory: 'aerial' },
  captain: { palette: 'mint', body: 'square', face: 'dots', accessory: 'aerial' },
  headset: { palette: 'teal', body: 'capsule', face: 'dots', accessory: 'headset' },
  search: { palette: 'ocean', body: 'round', face: 'lens', accessory: 'aerial' },
  pen: { palette: 'coral', body: 'capsule', face: 'dots', accessory: 'aerial' },
  image: { palette: 'iris', body: 'round', face: 'dots', accessory: 'crest' },
  layout: { palette: 'honey', body: 'square', face: 'bars', accessory: 'aerial' },
}

export function lookFor(preset: string): RobotLook {
  return looks[preset] ?? looks.spark
}
