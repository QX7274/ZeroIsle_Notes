import { unwrapResponse } from '../unwrapResponse';

describe('unwrapResponse', () => {
  test('keeps a raw array payload', () => {
    const payload = [{id: '1'}];
    expect(unwrapResponse(payload)).toBe(payload);
  });

  test('keeps a plain object payload that has a data field', () => {
    const payload = {data: {theme: 'dark'}, id: 'g1'};
    expect(unwrapResponse(payload)).toBe(payload);
  });

  test('unwraps a real axios response', () => {
    const payload = {id: '1'};
    expect(unwrapResponse({data: payload, status: 200, config: {url: '/x'}})).toBe(payload);
  });

  test('handles undefined/null', () => {
    expect(unwrapResponse(undefined)).toBeUndefined();
    expect(unwrapResponse(null)).toBeNull();
  });
});
