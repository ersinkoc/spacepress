// Checked JavaScript can supply a dynamic ResponseInit, including inherited getters.
class Options {
  get status() { return { valueOf: () => { this.ready = true; return "201.9"; } }; }
  get statusText() { return this.ready ? "Created" : "Too early"; }
  get headers() { return { "X-Test": "inherited" }; }
}

function inspect(init) {
  try {
    const response = new Response(null, init);
    return [response.status, response.statusText, response.headers.get("x-test")];
  } catch (error) {
    return error.name;
  }
}

exports.responseOptions = function () {
  return [
    new Options(), { headers: null }, { status: null }, { statusText: null }, 42,
    { status: 0, headers: 2 }, { status: 0, statusText: "☃" }, { status: 0, statusText: "\n" },
  ].map(inspect);
};
