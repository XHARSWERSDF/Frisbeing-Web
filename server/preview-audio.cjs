// Support native media seeking in the local static preview.
module.exports = function sendAudio(req, res, content) {
  const size = content.length;
  const headers = { 'Content-Type':'audio/wav', 'Accept-Ranges':'bytes', 'Cache-Control':'no-cache' };
  if (!req.headers.range) {
    res.writeHead(200, { ...headers, 'Content-Length': size });
    res.end(content);
    return;
  }
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    if (start <= end && start < size) {
      res.writeHead(206, { ...headers, 'Content-Length':end-start+1, 'Content-Range':`bytes ${start}-${end}/${size}` });
      res.end(content.subarray(start,end+1));
      return;
    }
  }
  res.writeHead(416, { ...headers, 'Content-Range':`bytes */${size}` });
  res.end();
};
