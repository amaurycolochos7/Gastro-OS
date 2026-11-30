export async function resolve(specifier, context, next) {
  try { return await next(specifier, context) } catch (e) {
    if ((specifier.startsWith('.') || specifier.startsWith('file:')) && !/\.[cm]?[jt]sx?$/.test(specifier)) return next(specifier + '.ts', context)
    if (specifier.startsWith('@/')) return next(new URL('../../../src/' + specifier.slice(2) + '.ts', import.meta.url).href, context)
    throw e
  }
}
