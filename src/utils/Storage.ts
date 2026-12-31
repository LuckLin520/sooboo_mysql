const jsonParse = (data: any): any => {
  try {
    return JSON.parse(data)
  } catch (error) {
    return data
  }
}

export class Storage {
  private static store = window.localStorage

  protected static excludeKeys = ['excludeKeys']

  public static set(key: string, value: any) {
    Storage.store.setItem(key, JSON.stringify(value))
  }

  public static get(key: string) {
    const value = Storage.store.getItem(key)
    return value ? jsonParse(value) : value
  }

  public static remove(key: string) {
    Storage.store.removeItem(key)
  }

  public static clear(isAll = false) {
    const excludeMaps: Record<string, any> = {}
    if (!isAll) {
      Storage.excludeKeys.forEach((key: string) => (excludeMaps[key] = Storage.get(key)))
    }
    Storage.store.clear()
    if (!isAll) {
      // eslint-disable-next-line guard-for-in
      for (const key in excludeMaps) {
        const val = excludeMaps[key]
        if (Object.hasOwn(excludeMaps, key) && val !== void 0) {
          Storage.set(key, val)
        }
      }
    }
  }
}
