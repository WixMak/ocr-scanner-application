export const pageAt = <Page>(pages: readonly Page[], pageIndex: number): Page => {
  const page = pages[pageIndex];
  if (page === undefined) {
    throw new RangeError(`Page ${pageIndex} does not exist.`);
  }
  return page;
};
