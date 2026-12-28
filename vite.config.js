import { viteSingleFile } from "vite-plugin-singlefile";
export default {
  plugins: [viteSingleFile()],
  build: {
    rollupOptions: {
      onwarn(warn, emit) {
        if (warn.code !== "MODULE_LEVEL_DIRECTIVE") emit(warn);
      },
    },
  },
};
