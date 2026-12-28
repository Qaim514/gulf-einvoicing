declare module 'saxon-js' {
  const SaxonJS: {
    transform(
      options: {
        stylesheetFileName?: string;
        stylesheetInternal?: object;
        sourceText: string;
        destination: 'serialized';
      },
      mode: 'async',
    ): Promise<{ principalResult: string }>;
  };
  export default SaxonJS;
}
