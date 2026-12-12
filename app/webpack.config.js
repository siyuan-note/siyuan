const path = require("path");
const ChunkScopePlugin = require("./scripts/chunk-scope");
const PreserveWatchAssetsPlugin = require("./scripts/preserve-watch-assets");
const webpack = require("webpack");
const pkg = require("./package.json");
const MiniCssExtractPlugin = require("mini-css-extract-plugin");
const HtmlWebpackPlugin = require("html-webpack-plugin");
const {EsbuildPlugin} = require("esbuild-loader");

module.exports = (env, argv) => {
    return {
        mode: argv.mode || "development",
        watch: argv.mode !== "production",
        devtool: argv.mode !== "production" ? "source-map" : false,
        target: "electron-renderer",
        output: {
            // 首次输出时清理，开发期间的后续输出由插件保留旧资源。
            clean: true,
            globalObject: "globalThis",
            publicPath: "auto",
            filename: "[name].[chunkhash].js",
            path: path.resolve(__dirname, "stage/build/app"),
        },
        entry: {
            "startup": {import: "./src/boot/startup.ts", runtime: false},
            "main": {import: "./src/index.ts", dependOn: "startup"},
            "window": "./src/window/index.ts",
            "settings": "./src/config/setting/window.ts",
        },
        resolve: {
            extensions: [".ts", ".js", ".tpl", ".scss", ".png", ".svg"],
        },
        optimization: {
            minimize: argv.mode === "production",
            minimizer: [
                new EsbuildPlugin({
                    target: "es2021",
                    sourcemap: argv.mode !== "production",
                }),
            ],
            // 独立窗口与设置窗口共享 runtime，主窗口使用诊断入口的 runtime。
            runtimeChunk: "single",
            splitChunks: {
                // 诊断入口独立执行，主程序资源失败时仍可显示错误。
                chunks: chunk => chunk.name !== "startup",
                minSize: 20000,
                cacheGroups: {
                    // MP3 编码器仅由录音 Worker 使用，单独分包可避免主界面提前加载。
                    recordMediaEncoder: {
                        test: /[\\/]node_modules[\\/]@breezystack[\\/]lamejs[\\/]/,
                        name: "record-media-encoder",
                        priority: 20,
                        enforce: true,
                    },
                    // 第三方依赖统一进 vendors chunk（dayjs、iconv-lite、@tiptap/* 等）
                    vendors: {
                        test: /[\\/]node_modules[\\/]/,
                        name: "vendors",
                        priority: 10,
                    },
                    // main 与 window 两入口共享的业务码（constants / layout / protyle / editor / plugin ...），
                    // 提取到 common chunk 以消除两入口约 90% 的重复打包
                    common: {
                        name: "common",
                        minChunks: 2,
                        priority: 5,
                        reuseExistingChunk: true,
                    },
                },
            },
        },
        module: {
            rules: [
                {
                    test: /\.tpl/,
                    include: [
                        path.resolve(__dirname, "src/assets/template/app/index.tpl"),
                        path.resolve(__dirname, "src/assets/template/app/window.tpl"),
                        path.resolve(__dirname, "src/assets/template/app/settings.tpl")],
                    loader: "html-loader",
                    options: {
                        sources: false,
                        preprocessor: (html) => html.replace("?v=SIYUAN_VERSION", "?v=" + pkg.version),
                    },
                },
                {
                    test: /\.ts(x?)$/,
                    include: [path.resolve(__dirname, "src")],
                    use: [
                        {
                            loader: "esbuild-loader",
                            options: {
                                target: "es2021",
                                sourcemap: argv.mode !== "production",
                            },
                        },
                        {
                            loader: "ifdef-loader", options: {
                                BROWSER: false,
                                MOBILE: false,
                            },
                        },
                    ],
                },
                {
                    test: /\.scss$/,
                    include: [
                        path.resolve(__dirname, "src/assets/scss"),
                    ],
                    use: [
                        MiniCssExtractPlugin.loader,
                        {
                            loader: "css-loader", // translates CSS into CommonJS
                            options: {
                                sourceMap: argv.mode !== "production",
                            },
                        },
                        {
                            loader: "sass-loader", // compiles Sass to CSS
                            options: {
                                sourceMap: argv.mode !== "production",
                            },
                        },
                    ],
                },
                {
                    test: /task-(canceled|in-progress|unchecked)\.svg$/,
                    type: "asset/inline",
                },
                {
                    test: /\.(png|svg)$/,
                    exclude: /task-(canceled|in-progress|unchecked)\.svg$/,
                    use: [
                        {
                            loader: "file-loader",
                            options: {
                                name: "[name].[ext]",
                                outputPath: "../../",
                            },
                        },
                    ],
                },
            ],
        },
        plugins: [
            new PreserveWatchAssetsPlugin(),
            new ChunkScopePlugin(),
            new webpack.DefinePlugin({
                SIYUAN_VERSION: JSON.stringify(pkg.version),
                NODE_ENV: JSON.stringify(argv.mode),
            }),
            new MiniCssExtractPlugin({
                filename: "base.[contenthash].css",
            }),
            new HtmlWebpackPlugin({
                inject: "head",
                chunks: ["startup", "main"],
                chunksSortMode: "manual",
                filename: "index.html",
                template: "src/assets/template/app/index.tpl",
            }),
            new HtmlWebpackPlugin({
                inject: "head",
                chunks: ["window"],
                filename: "window.html",
                template: "src/assets/template/app/window.tpl",
            }),
            new HtmlWebpackPlugin({
                inject: "head",
                chunks: ["settings"],
                filename: "settings.html",
                template: "src/assets/template/app/settings.tpl",
            }),
        ],
    };
};
