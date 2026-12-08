const assert = require('node:assert/strict');

async function checkPagination({ call, local, functionUrl, identity, password }) {
  const account = identity('pagination-owner');
  assert.equal((await call('/auth/register', { at: local, method: 'POST', body: account })).status, 201);
  const login = await call('/auth/login', { at: local, method: 'POST', body: { identifier: account.username, password } });
  assert.equal(login.status, 200);
  const access = login.data.accessToken;
  const created = await call('/servers', { at: local, access, method: 'POST', body: { name: 'Pagination fixture' } });
  assert.equal(created.status, 201);
  assert.equal((await call('/agent/register', { at: local, method: 'POST', body: {
    registrationToken: created.data.enrollment.registrationToken, version: '0.2.1',
  } })).status, 201);

  const cases = [
    ['', 200, 1, 20, 1],
    ['?page=1&limit=20', 200, 1, 20, 1],
    ['?page=%32&limit=1', 200, 2, 1, 0],
    ['?page=0&limit=20', 400],
    ['?page=1&limit=101', 400],
    ['?page=abc&limit=20', 400],
    ['?page=1&page=2&limit=20', 400],
    ['?page=1&limit=20&unknown=true', 400],
  ];
  for (const path of ['/servers', `/servers/${created.data.server.id}/tasks`]) {
    for (const [query, status, page, limit, itemCount] of cases) {
      const direct = await call(path + query, { at: local, access });
      assert.equal(direct.status, status, `standalone ${path}${query}`);
      if (status === 200) {
        assert.equal(direct.data.page, page);
        assert.equal(direct.data.limit, limit);
        assert.equal(direct.data.total, 1);
        assert.equal(direct.data.items.length, itemCount);
      } else {
        assert.equal(direct.error.code, 'VALIDATION_ERROR');
      }
      const marker = '__hacore_path=' + encodeURIComponent(path.slice(1));
      const inputs = [
        path + query + (query ? '&' : '?') + marker,
        '/index?' + (query ? query.slice(1) + '&' : '') + marker,
      ];
      for (const input of inputs) {
        const actual = await call(input, { at: functionUrl, access });
        assert.equal(actual.status, status, `Vercel ${input}`);
        const comparable = (value) => value.items ? { ...value,
          items: value.items.map(({ connectionCheckedAt, ...item }) => item) } : value;
        assert.deepEqual(comparable(actual.data ?? actual.error), comparable(direct.data ?? direct.error), `Vercel ${input}`);
      }
    }
  }
  assert.equal((await call('/servers?page=1&limit=20&__hacore_path=users%2Fme', { at: functionUrl, access })).data.total, 1);
}

module.exports = { checkPagination };
