// meta-repository 測試的假資料：假的 LINE MID、假的來源識別 digest、格式錯誤的輸入與預期錯誤。不含任何真實使用者資料。

export const FAKE_MID_A = 'u' + '0'.repeat(32);
export const FAKE_MID_B = 'u' + '1'.repeat(32);
export const FAKE_DIGEST_1 = '1'.repeat(64);
export const FAKE_DIGEST_2 = '2'.repeat(64);

/** 第一次綁定的輸入（帳號 A、digest 1）。 */
export const FAKE_BIND_A1 = { ownMid: FAKE_MID_A, sourceIdentityDigest: FAKE_DIGEST_1 } as const;
/** 同一帳號、換了 digest。 */
export const FAKE_BIND_A2 = { ownMid: FAKE_MID_A, sourceIdentityDigest: FAKE_DIGEST_2 } as const;
/** 換了帳號。 */
export const FAKE_BIND_B2 = { ownMid: FAKE_MID_B, sourceIdentityDigest: FAKE_DIGEST_2 } as const;
/** 依序綁定 A1、A2、B2、A1 時，預期的 generation。 */
export const EXPECTED_GENERATIONS = [1, 2, 3, 4] as const;

/** 格式錯誤的 digest 與預期錯誤訊息。 */
export const FAKE_BIND_BAD_DIGEST = { ownMid: FAKE_MID_A, sourceIdentityDigest: 'x' } as const;
export const EXPECTED_BAD_DIGEST_ERROR = 'Invalid external source identity digest';
/** 空的 MID 與預期錯誤訊息。 */
export const FAKE_BIND_EMPTY_MID = { ownMid: '', sourceIdentityDigest: FAKE_DIGEST_1 } as const;
export const EXPECTED_EMPTY_MID_ERROR = 'Invalid verified LINE MID';

/** 直接寫入 meta 的格式錯誤選擇（generation 0）。 */
export const FAKE_SELECTION_KEY = 'external_source';
export const FAKE_MALFORMED_SELECTION = { ownMid: FAKE_MID_A, sourceId: 's', generation: 0, sourceIdentityDigest: FAKE_DIGEST_1 } as const;

/** 假的官方 build 信任文件。 */
export const FAKE_OFFICIAL_BUILD_TRUST = { schemaVersion: 1 as const, accepted: [] };
