import { Config } from '@remotion/cli/config'

/**
 * 这个 bundle 只在本机渲染时用，不给人读、也不上报错误栈：
 * - 不需要 source map（prepare 脚本本来也会删）；
 * - 打开 webpack 压缩，19MB 的 bundle 能压到约 6MB，
 *   App 体积和每次渲染的加载时间都跟着降。
 */
Config.overrideWebpackConfig((config) => ({
  ...config,
  devtool: false,
  optimization: {
    ...(config.optimization ?? {}),
    minimize: true,
    minimizer: undefined,
  },
}))
