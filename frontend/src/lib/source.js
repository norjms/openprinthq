// Where the source of the hub that runs here is: the commit its image was built from, or the project when it isn't known.
export const commit = typeof __OPHQ_APP_COMMIT__ === 'string' ? __OPHQ_APP_COMMIT__ : '';
export const SOURCE = `https://github.com/norjms/openprinthq${commit ? `/tree/${commit}` : ''}`;
