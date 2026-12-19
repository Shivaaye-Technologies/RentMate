/**
 * Off-platform contact details are not allowed anywhere members write (founder rule: no number sharing, no
 * WhatsApp or usernames, no outside payments). The database enforces this (private.contact_info in
 * supabase/migrations/20261128090000_contact_info_guard.sql); this copy lets the apps explain it before sending.
 * Both are tested against CONTACT_EXAMPLES so they stay in step.
 */
import { LOOKALIKE_FROM, LOOKALIKE_TO } from "./contactLookalikes";
import { NUMERIC_FOLD } from "./contactNumerics";
import { SYMBOL_CLASS } from "./contactEmoji";
import {
  CAPITAL_FROM,
  CAPITAL_TO,
  ENCLOSED_FROM,
  ENCLOSED_TO,
  LOWER_FROM,
  LOWER_TO,
} from "./contactCapitals";

export type ContactKind = "phone" | "email" | "handle" | "link" | "app" | "phrase";

// Version 13 (supabase/migrations/20261208090000_contact_guard_v13_number_runs_and_bank_intent.sql, on top of versions
// 12 to 2). Same steps, same order as the SQL. docs/CONTACT_FILTER_POLICY.md explains each rule, its trade-offs and the
// measured rates. Sources and helpers of earlier versions that version 13 no longer calls stay exported for the earlier
// versions' parity tests (their database functions stay installed).
/** v11 adds the Hindi "do" (2), "chaar" (4), "chhah"/"chah" (6) and "sunya" (0). */
const DIGIT_WORDS =
  "zero|one|two|three|four|five|six|seven|eight|nine|oh|shunya|sunya|ek|do|teen|char|chaar|paanch|panch|chhe|chhah|" +
  "chah|saat|aath|nau";
/**
 * v9: every Unicode decimal digit (all scripts, generated from the Unicode Nd category) and the Unicode 16 outlined
 * letters and digits, as ASCII; Cyrillic and Greek letters that look like Latin ones ("dir\u0435ctly" with a Cyrillic
 * \u0435), full-width @ and dot. The database translates the same code points (private.contact_normalise).
 */
const DIGIT_FROM =
  "\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669\u06f0\u06f1\u06f2\u06f3\u06f4\u06f5\u06f6\u06f7\u06f8\u06f9\u07c0\u07c1\u07c2\u07c3\u07c4\u07c5\u07c6\u07c7\u07c8\u07c9\u0966\u0967\u0968\u0969\u096a\u096b\u096c\u096d\u096e\u096f\u09e6\u09e7\u09e8\u09e9\u09ea\u09eb\u09ec\u09ed\u09ee\u09ef\u0a66\u0a67\u0a68\u0a69\u0a6a\u0a6b\u0a6c\u0a6d\u0a6e\u0a6f\u0ae6\u0ae7\u0ae8\u0ae9\u0aea\u0aeb\u0aec\u0aed\u0aee\u0aef\u0b66\u0b67\u0b68\u0b69\u0b6a\u0b6b\u0b6c\u0b6d\u0b6e\u0b6f\u0be6\u0be7\u0be8\u0be9\u0bea\u0beb\u0bec\u0bed\u0bee\u0bef\u0c66\u0c67\u0c68\u0c69\u0c6a\u0c6b\u0c6c\u0c6d\u0c6e\u0c6f\u0ce6\u0ce7\u0ce8\u0ce9\u0cea\u0ceb\u0cec\u0ced\u0cee\u0cef\u0d66\u0d67\u0d68\u0d69\u0d6a\u0d6b\u0d6c\u0d6d\u0d6e\u0d6f\u0de6\u0de7\u0de8\u0de9\u0dea\u0deb\u0dec\u0ded\u0dee\u0def\u0e50\u0e51\u0e52\u0e53\u0e54\u0e55\u0e56\u0e57\u0e58\u0e59\u0ed0\u0ed1\u0ed2\u0ed3\u0ed4\u0ed5\u0ed6\u0ed7\u0ed8\u0ed9\u0f20\u0f21\u0f22\u0f23\u0f24\u0f25\u0f26\u0f27\u0f28\u0f29\u1040\u1041\u1042\u1043\u1044\u1045\u1046\u1047\u1048\u1049\u1090\u1091\u1092\u1093\u1094\u1095\u1096\u1097\u1098\u1099\u17e0\u17e1\u17e2\u17e3\u17e4\u17e5\u17e6\u17e7\u17e8\u17e9\u1810\u1811\u1812\u1813\u1814\u1815\u1816\u1817\u1818\u1819\u1946\u1947\u1948\u1949\u194a\u194b\u194c\u194d\u194e\u194f\u19d0\u19d1\u19d2\u19d3\u19d4\u19d5\u19d6\u19d7\u19d8\u19d9\u1a80\u1a81\u1a82\u1a83\u1a84\u1a85\u1a86\u1a87\u1a88\u1a89\u1a90\u1a91\u1a92\u1a93\u1a94\u1a95\u1a96\u1a97\u1a98\u1a99\u1b50\u1b51\u1b52\u1b53\u1b54\u1b55\u1b56\u1b57\u1b58\u1b59\u1bb0\u1bb1\u1bb2\u1bb3\u1bb4\u1bb5\u1bb6\u1bb7\u1bb8\u1bb9\u1c40\u1c41\u1c42\u1c43\u1c44\u1c45\u1c46\u1c47\u1c48\u1c49\u1c50\u1c51\u1c52\u1c53\u1c54\u1c55\u1c56\u1c57\u1c58\u1c59\ua620\ua621\ua622\ua623\ua624\ua625\ua626\ua627\ua628\ua629\ua8d0\ua8d1\ua8d2\ua8d3\ua8d4\ua8d5\ua8d6\ua8d7\ua8d8\ua8d9\ua900\ua901\ua902\ua903\ua904\ua905\ua906\ua907\ua908\ua909\ua9d0\ua9d1\ua9d2\ua9d3\ua9d4\ua9d5\ua9d6\ua9d7\ua9d8\ua9d9\ua9f0\ua9f1\ua9f2\ua9f3\ua9f4\ua9f5\ua9f6\ua9f7\ua9f8\ua9f9\uaa50\uaa51\uaa52\uaa53\uaa54\uaa55\uaa56\uaa57\uaa58\uaa59\uabf0\uabf1\uabf2\uabf3\uabf4\uabf5\uabf6\uabf7\uabf8\uabf9\uff10\uff11\uff12\uff13\uff14\uff15\uff16\uff17\uff18\uff19\u{104a0}\u{104a1}\u{104a2}\u{104a3}\u{104a4}\u{104a5}\u{104a6}\u{104a7}\u{104a8}\u{104a9}\u{10d30}\u{10d31}\u{10d32}\u{10d33}\u{10d34}\u{10d35}\u{10d36}\u{10d37}\u{10d38}\u{10d39}\u{10d40}\u{10d41}\u{10d42}\u{10d43}\u{10d44}\u{10d45}\u{10d46}\u{10d47}\u{10d48}\u{10d49}\u{11066}\u{11067}\u{11068}\u{11069}\u{1106a}\u{1106b}\u{1106c}\u{1106d}\u{1106e}\u{1106f}\u{110f0}\u{110f1}\u{110f2}\u{110f3}\u{110f4}\u{110f5}\u{110f6}\u{110f7}\u{110f8}\u{110f9}\u{11136}\u{11137}\u{11138}\u{11139}\u{1113a}\u{1113b}\u{1113c}\u{1113d}\u{1113e}\u{1113f}\u{111d0}\u{111d1}\u{111d2}\u{111d3}\u{111d4}\u{111d5}\u{111d6}\u{111d7}\u{111d8}\u{111d9}\u{112f0}\u{112f1}\u{112f2}\u{112f3}\u{112f4}\u{112f5}\u{112f6}\u{112f7}\u{112f8}\u{112f9}\u{11450}\u{11451}\u{11452}\u{11453}\u{11454}\u{11455}\u{11456}\u{11457}\u{11458}\u{11459}\u{114d0}\u{114d1}\u{114d2}\u{114d3}\u{114d4}\u{114d5}\u{114d6}\u{114d7}\u{114d8}\u{114d9}\u{11650}\u{11651}\u{11652}\u{11653}\u{11654}\u{11655}\u{11656}\u{11657}\u{11658}\u{11659}\u{116c0}\u{116c1}\u{116c2}\u{116c3}\u{116c4}\u{116c5}\u{116c6}\u{116c7}\u{116c8}\u{116c9}\u{116d0}\u{116d1}\u{116d2}\u{116d3}\u{116d4}\u{116d5}\u{116d6}\u{116d7}\u{116d8}\u{116d9}\u{116da}\u{116db}\u{116dc}\u{116dd}\u{116de}\u{116df}\u{116e0}\u{116e1}\u{116e2}\u{116e3}\u{11730}\u{11731}\u{11732}\u{11733}\u{11734}\u{11735}\u{11736}\u{11737}\u{11738}\u{11739}\u{118e0}\u{118e1}\u{118e2}\u{118e3}\u{118e4}\u{118e5}\u{118e6}\u{118e7}\u{118e8}\u{118e9}\u{11950}\u{11951}\u{11952}\u{11953}\u{11954}\u{11955}\u{11956}\u{11957}\u{11958}\u{11959}\u{11bf0}\u{11bf1}\u{11bf2}\u{11bf3}\u{11bf4}\u{11bf5}\u{11bf6}\u{11bf7}\u{11bf8}\u{11bf9}\u{11c50}\u{11c51}\u{11c52}\u{11c53}\u{11c54}\u{11c55}\u{11c56}\u{11c57}\u{11c58}\u{11c59}\u{11d50}\u{11d51}\u{11d52}\u{11d53}\u{11d54}\u{11d55}\u{11d56}\u{11d57}\u{11d58}\u{11d59}\u{11da0}\u{11da1}\u{11da2}\u{11da3}\u{11da4}\u{11da5}\u{11da6}\u{11da7}\u{11da8}\u{11da9}\u{11de0}\u{11de1}\u{11de2}\u{11de3}\u{11de4}\u{11de5}\u{11de6}\u{11de7}\u{11de8}\u{11de9}\u{11f50}\u{11f51}\u{11f52}\u{11f53}\u{11f54}\u{11f55}\u{11f56}\u{11f57}\u{11f58}\u{11f59}\u{16130}\u{16131}\u{16132}\u{16133}\u{16134}\u{16135}\u{16136}\u{16137}\u{16138}\u{16139}\u{16a60}\u{16a61}\u{16a62}\u{16a63}\u{16a64}\u{16a65}\u{16a66}\u{16a67}\u{16a68}\u{16a69}\u{16ac0}\u{16ac1}\u{16ac2}\u{16ac3}\u{16ac4}\u{16ac5}\u{16ac6}\u{16ac7}\u{16ac8}\u{16ac9}\u{16b50}\u{16b51}\u{16b52}\u{16b53}\u{16b54}\u{16b55}\u{16b56}\u{16b57}\u{16b58}\u{16b59}\u{16d70}\u{16d71}\u{16d72}\u{16d73}\u{16d74}\u{16d75}\u{16d76}\u{16d77}\u{16d78}\u{16d79}\u{1ccf0}\u{1ccf1}\u{1ccf2}\u{1ccf3}\u{1ccf4}\u{1ccf5}\u{1ccf6}\u{1ccf7}\u{1ccf8}\u{1ccf9}\u{1d7ce}\u{1d7cf}\u{1d7d0}\u{1d7d1}\u{1d7d2}\u{1d7d3}\u{1d7d4}\u{1d7d5}\u{1d7d6}\u{1d7d7}\u{1d7d8}\u{1d7d9}\u{1d7da}\u{1d7db}\u{1d7dc}\u{1d7dd}\u{1d7de}\u{1d7df}\u{1d7e0}\u{1d7e1}\u{1d7e2}\u{1d7e3}\u{1d7e4}\u{1d7e5}\u{1d7e6}\u{1d7e7}\u{1d7e8}\u{1d7e9}\u{1d7ea}\u{1d7eb}\u{1d7ec}\u{1d7ed}\u{1d7ee}\u{1d7ef}\u{1d7f0}\u{1d7f1}\u{1d7f2}\u{1d7f3}\u{1d7f4}\u{1d7f5}\u{1d7f6}\u{1d7f7}\u{1d7f8}\u{1d7f9}\u{1d7fa}\u{1d7fb}\u{1d7fc}\u{1d7fd}\u{1d7fe}\u{1d7ff}\u{1e140}\u{1e141}\u{1e142}\u{1e143}\u{1e144}\u{1e145}\u{1e146}\u{1e147}\u{1e148}\u{1e149}\u{1e2f0}\u{1e2f1}\u{1e2f2}\u{1e2f3}\u{1e2f4}\u{1e2f5}\u{1e2f6}\u{1e2f7}\u{1e2f8}\u{1e2f9}\u{1e4f0}\u{1e4f1}\u{1e4f2}\u{1e4f3}\u{1e4f4}\u{1e4f5}\u{1e4f6}\u{1e4f7}\u{1e4f8}\u{1e4f9}\u{1e5f1}\u{1e5f2}\u{1e5f3}\u{1e5f4}\u{1e5f5}\u{1e5f6}\u{1e5f7}\u{1e5f8}\u{1e5f9}\u{1e5fa}\u{1e950}\u{1e951}\u{1e952}\u{1e953}\u{1e954}\u{1e955}\u{1e956}\u{1e957}\u{1e958}\u{1e959}\u{1fbf0}\u{1fbf1}\u{1fbf2}\u{1fbf3}\u{1fbf4}\u{1fbf5}\u{1fbf6}\u{1fbf7}\u{1fbf8}\u{1fbf9}\ua7f1\u{1ccd6}\u{1ccd7}\u{1ccd8}\u{1ccd9}\u{1ccda}\u{1ccdb}\u{1ccdc}\u{1ccdd}\u{1ccde}\u{1ccdf}\u{1cce0}\u{1cce1}\u{1cce2}\u{1cce3}\u{1cce4}\u{1cce5}\u{1cce6}\u{1cce7}\u{1cce8}\u{1cce9}\u{1ccea}\u{1cceb}\u{1ccec}\u{1cced}\u{1ccee}\u{1ccef}\u{1ccf0}\u{1ccf1}\u{1ccf2}\u{1ccf3}\u{1ccf4}\u{1ccf5}\u{1ccf6}\u{1ccf7}\u{1ccf8}\u{1ccf9}";
const DIGIT_TO =
  "0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789sabcdefghijklmnopqrstuvwxyz0123456789";
const CONFUSABLE_FROM =
  "\u0430\u0435\u043e\u0440\u0441\u0443\u0445\u0456\u0458\u0455\u0501\u051b\u051d\u04cf\u04bb\u03b1\u03bf\u03b5\u03c1\u03bd\u03b9\u03ba\u03c4\u03c5\u03c7\u0131\u0410\u0415\u041e\u0420\u0421\u0423\u0425\u0406\u0408\u0405\u04ba\u0391\u039f\u0395\u03a1\u039d\u0399\u039a\u03a4\u03a5\u03a7\uff20\uff0e";
const CONFUSABLE_TO = "aeopcyxijsdqwlhaoepviktuxiaeopcyxijshaoepniktyx@.";
/**
 * v10: more look-alikes: Latin small capitals and IPA letters, Armenian, Cherokee (capital and small), more Greek
 * and Cyrillic, and regional indicator letters (the letters flags are built from). Generated from code points.
 */
const CONFUSABLE_FROM_V10 =
  "\u1d00\u0299\u1d04\u1d05\u1d07\ua730\u0262\u029c\u026a\u1d0a\u1d0b\u029f\u1d0d\u0274\u1d0f\u1d18\u0280\ua731\u1d1b\u1d1c\u1d20\u1d21\u028f\u1d22\u0269\u0251\u0261\u0275\u01bf\u0585\u057d\u0581\u0570\u0578\u0566\u0565\u0555\u054d\u0575\u13aa\uab7a\u13f4\u13fc\u13df\uabaf\u13a0\uab70\u13ac\uab7c\u13c0\uab90\u13bb\uab8b\u13a5\uab75\u13ab\uab7b\u13e6\uabb6\u13de\uabae\u13b7\uab87\u13e2\uabb2\u13a1\uab71\u13da\uabaa\u13a2\uab72\u13d9\uaba9\u13b3\uab83\u13c3\uab93\u13a9\uab79\u13d4\uaba4\u03f2\u03f3\u03b7\u03bc\u0475\u04bd\u0491\u0433\u043f\u0457\u{1f1e6}\u{1f1e7}\u{1f1e8}\u{1f1e9}\u{1f1ea}\u{1f1eb}\u{1f1ec}\u{1f1ed}\u{1f1ee}\u{1f1ef}\u{1f1f0}\u{1f1f1}\u{1f1f2}\u{1f1f3}\u{1f1f4}\u{1f1f5}\u{1f1f6}\u{1f1f7}\u{1f1f8}\u{1f1f9}\u{1f1fa}\u{1f1fb}\u{1f1fc}\u{1f1fd}\u{1f1fe}\u{1f1ff}";
const CONFUSABLE_TO_V10 =
  "abcdefghijklmnoprstuvwyziagopoughnqeoujaabbccddeegghhiijjkkllmmpprrssttvvwwzzyywwcjnuverrniabcdefghijklmnopqrstuvwxyz";
/** v10: every combining mark (Unicode category M), for removing marks written over ASCII text ("9\u20e3", "dir\u20ddectly"). */
const MARKS =
  "\u0300-\u036f\u0483-\u0489\u0591-\u05bd\u05bf\u05c1-\u05c2\u05c4-\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e4\u06e7-\u06e8\u06ea-\u06ed\u0711\u0730-\u074a\u07a6-\u07b0\u07eb-\u07f3\u07fd\u0816-\u0819\u081b-\u0823\u0825-\u0827\u0829-\u082d\u0859-\u085b\u0897-\u089f\u08ca-\u08e1\u08e3-\u0903\u093a-\u093c\u093e-\u094f\u0951-\u0957\u0962-\u0963\u0981-\u0983\u09bc\u09be-\u09c4\u09c7-\u09c8\u09cb-\u09cd\u09d7\u09e2-\u09e3\u09fe\u0a01-\u0a03\u0a3c\u0a3e-\u0a42\u0a47-\u0a48\u0a4b-\u0a4d\u0a51\u0a70-\u0a71\u0a75\u0a81-\u0a83\u0abc\u0abe-\u0ac5\u0ac7-\u0ac9\u0acb-\u0acd\u0ae2-\u0ae3\u0afa-\u0aff\u0b01-\u0b03\u0b3c\u0b3e-\u0b44\u0b47-\u0b48\u0b4b-\u0b4d\u0b55-\u0b57\u0b62-\u0b63\u0b82\u0bbe-\u0bc2\u0bc6-\u0bc8\u0bca-\u0bcd\u0bd7\u0c00-\u0c04\u0c3c\u0c3e-\u0c44\u0c46-\u0c48\u0c4a-\u0c4d\u0c55-\u0c56\u0c62-\u0c63\u0c81-\u0c83\u0cbc\u0cbe-\u0cc4\u0cc6-\u0cc8\u0cca-\u0ccd\u0cd5-\u0cd6\u0ce2-\u0ce3\u0cf3\u0d00-\u0d03\u0d3b-\u0d3c\u0d3e-\u0d44\u0d46-\u0d48\u0d4a-\u0d4d\u0d57\u0d62-\u0d63\u0d81-\u0d83\u0dca\u0dcf-\u0dd4\u0dd6\u0dd8-\u0ddf\u0df2-\u0df3\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\u0eb1\u0eb4-\u0ebc\u0ec8-\u0ece\u0f18-\u0f19\u0f35\u0f37\u0f39\u0f3e-\u0f3f\u0f71-\u0f84\u0f86-\u0f87\u0f8d-\u0f97\u0f99-\u0fbc\u0fc6\u102b-\u103e\u1056-\u1059\u105e-\u1060\u1062-\u1064\u1067-\u106d\u1071-\u1074\u1082-\u108d\u108f\u109a-\u109d\u135d-\u135f\u1712-\u1715\u1732-\u1734\u1752-\u1753\u1772-\u1773\u17b4-\u17d3\u17dd\u180b-\u180d\u180f\u1885-\u1886\u18a9\u1920-\u192b\u1930-\u193b\u1a17-\u1a1b\u1a55-\u1a5e\u1a60-\u1a7c\u1a7f\u1ab0-\u1add\u1ae0-\u1aeb\u1b00-\u1b04\u1b34-\u1b44\u1b6b-\u1b73\u1b80-\u1b82\u1ba1-\u1bad\u1be6-\u1bf3\u1c24-\u1c37\u1cd0-\u1cd2\u1cd4-\u1ce8\u1ced\u1cf4\u1cf7-\u1cf9\u1dc0-\u1dff\u20d0-\u20f0\u2cef-\u2cf1\u2d7f\u2de0-\u2dff\u302a-\u302f\u3099-\u309a\ua66f-\ua672\ua674-\ua67d\ua69e-\ua69f\ua6f0-\ua6f1\ua802\ua806\ua80b\ua823-\ua827\ua82c\ua880-\ua881\ua8b4-\ua8c5\ua8e0-\ua8f1\ua8ff\ua926-\ua92d\ua947-\ua953\ua980-\ua983\ua9b3-\ua9c0\ua9e5\uaa29-\uaa36\uaa43\uaa4c-\uaa4d\uaa7b-\uaa7d\uaab0\uaab2-\uaab4\uaab7-\uaab8\uaabe-\uaabf\uaac1\uaaeb-\uaaef\uaaf5-\uaaf6\uabe3-\uabea\uabec-\uabed\ufb1e\ufe00-\ufe0f\ufe20-\ufe2f\u{101fd}\u{102e0}\u{10376}-\u{1037a}\u{10a01}-\u{10a03}\u{10a05}-\u{10a06}\u{10a0c}-\u{10a0f}\u{10a38}-\u{10a3a}\u{10a3f}\u{10ae5}-\u{10ae6}\u{10d24}-\u{10d27}\u{10d69}-\u{10d6d}\u{10eab}-\u{10eac}\u{10efa}-\u{10eff}\u{10f46}-\u{10f50}\u{10f82}-\u{10f85}\u{11000}-\u{11002}\u{11038}-\u{11046}\u{11070}\u{11073}-\u{11074}\u{1107f}-\u{11082}\u{110b0}-\u{110ba}\u{110c2}\u{11100}-\u{11102}\u{11127}-\u{11134}\u{11145}-\u{11146}\u{11173}\u{11180}-\u{11182}\u{111b3}-\u{111c0}\u{111c9}-\u{111cc}\u{111ce}-\u{111cf}\u{1122c}-\u{11237}\u{1123e}\u{11241}\u{112df}-\u{112ea}\u{11300}-\u{11303}\u{1133b}-\u{1133c}\u{1133e}-\u{11344}\u{11347}-\u{11348}\u{1134b}-\u{1134d}\u{11357}\u{11362}-\u{11363}\u{11366}-\u{1136c}\u{11370}-\u{11374}\u{113b8}-\u{113c0}\u{113c2}\u{113c5}\u{113c7}-\u{113ca}\u{113cc}-\u{113d0}\u{113d2}\u{113e1}-\u{113e2}\u{11435}-\u{11446}\u{1145e}\u{114b0}-\u{114c3}\u{115af}-\u{115b5}\u{115b8}-\u{115c0}\u{115dc}-\u{115dd}\u{11630}-\u{11640}\u{116ab}-\u{116b7}\u{1171d}-\u{1172b}\u{1182c}-\u{1183a}\u{11930}-\u{11935}\u{11937}-\u{11938}\u{1193b}-\u{1193e}\u{11940}\u{11942}-\u{11943}\u{119d1}-\u{119d7}\u{119da}-\u{119e0}\u{119e4}\u{11a01}-\u{11a0a}\u{11a33}-\u{11a39}\u{11a3b}-\u{11a3e}\u{11a47}\u{11a51}-\u{11a5b}\u{11a8a}-\u{11a99}\u{11b60}-\u{11b67}\u{11c2f}-\u{11c36}\u{11c38}-\u{11c3f}\u{11c92}-\u{11ca7}\u{11ca9}-\u{11cb6}\u{11d31}-\u{11d36}\u{11d3a}\u{11d3c}-\u{11d3d}\u{11d3f}-\u{11d45}\u{11d47}\u{11d8a}-\u{11d8e}\u{11d90}-\u{11d91}\u{11d93}-\u{11d97}\u{11ef3}-\u{11ef6}\u{11f00}-\u{11f01}\u{11f03}\u{11f34}-\u{11f3a}\u{11f3e}-\u{11f42}\u{11f5a}\u{13440}\u{13447}-\u{13455}\u{1611e}-\u{1612f}\u{16af0}-\u{16af4}\u{16b30}-\u{16b36}\u{16f4f}\u{16f51}-\u{16f87}\u{16f8f}-\u{16f92}\u{16fe4}\u{16ff0}-\u{16ff1}\u{1bc9d}-\u{1bc9e}\u{1cf00}-\u{1cf2d}\u{1cf30}-\u{1cf46}\u{1d165}-\u{1d169}\u{1d16d}-\u{1d172}\u{1d17b}-\u{1d182}\u{1d185}-\u{1d18b}\u{1d1aa}-\u{1d1ad}\u{1d242}-\u{1d244}\u{1da00}-\u{1da36}\u{1da3b}-\u{1da6c}\u{1da75}\u{1da84}\u{1da9b}-\u{1da9f}\u{1daa1}-\u{1daaf}\u{1e000}-\u{1e006}\u{1e008}-\u{1e018}\u{1e01b}-\u{1e021}\u{1e023}-\u{1e024}\u{1e026}-\u{1e02a}\u{1e08f}\u{1e130}-\u{1e136}\u{1e2ae}\u{1e2ec}-\u{1e2ef}\u{1e4ec}-\u{1e4ef}\u{1e5ee}-\u{1e5ef}\u{1e6e3}\u{1e6e6}\u{1e6ee}-\u{1e6ef}\u{1e6f5}\u{1e8d0}-\u{1e8d6}\u{1e944}-\u{1e94a}\u{e0100}-\u{e01ef}";
/** v10: currency symbols (Unicode category Sc). They keep amounts apart ("\u20b9750 \u20b9900 \u20b91200"). */
const CURRENCY =
  "\u0024\u00a2-\u00a5\u058f\u060b\u07fe-\u07ff\u09f2-\u09f3\u09fb\u0af1\u0bf9\u0e3f\u17db\u20a0-\u20c1\ua838\ufdfc\ufe69\uff04\uffe0-\uffe1\uffe5-\uffe6\u{11fdd}-\u{11fe0}\u{1e2ff}\u{1ecb0}";
const FOLD = new Map<string, string>([
  ...Array.from(DIGIT_FROM).map((c, i): [string, string] => [c, DIGIT_TO[i]]),
  ...Array.from(CONFUSABLE_FROM).map((c, i): [string, string] => [c, CONFUSABLE_TO[i]]),
  ...Array.from(CONFUSABLE_FROM_V10).map((c, i): [string, string] => [c, CONFUSABLE_TO_V10[i]]),
  // v11: Unicode's look-alike table and every Latin letter with a stroke, hook or bar (contactLookalikes.ts).
  ...Array.from(LOOKALIKE_FROM).map((c, i): [string, string] => [c, LOOKALIKE_TO[i]]),
  // v14: dingbat, circled and other numeric characters NFKC leaves alone ("➒➑➐", "❾❽", "⓽⓼") as their digits.
  ...NUMERIC_FOLD,
]);
/** v14 (N11): capital look-alikes and the fixed lower-case table (contactCapitals.ts, generated). */
const CAPITAL = new Map(Array.from(CAPITAL_FROM).map((c, i): [string, string] => [c, CAPITAL_TO[i]]));
/** Final review of v14 (F1): symbols named as a Latin letter, read as it first (contactCapitals.ts, generated). */
const ENCLOSED_TO_CHARS = Array.from(ENCLOSED_TO);
const ENCLOSED = new Map(
  Array.from(ENCLOSED_FROM).map((c, i): [string, string] => [c, ENCLOSED_TO_CHARS[i]]),
);
const LOWER_TO_CHARS = Array.from(LOWER_TO);
const LOWER = new Map(Array.from(LOWER_FROM).map((c, i): [string, string] => [c, LOWER_TO_CHARS[i]]));
/**
 * v9: characters that render as nothing (format controls, bidi marks, fillers, variation selectors, tags, control
 * characters) are removed before any rule runs: "98765\u200e43210" reads "9876543210". Line separators (U+0085) are
 * whitespace. The two split-check separators (U+001E, U+001F) are kept. The database removes the same set
 * (private.contact_normalise).
 */
export const INVISIBLE_SOURCE =
  "[\\u0000-\\u0008\\u000e-\\u001d\\u007f-\\u009f\\u00ad\\u034f\\u0600-\\u0605\\u061c\\u06dd\\u070f" +
  "\\u0890\\u0891\\u08e2\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180f\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u206f\\u2800" +
  "\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0\\ufff9-\\ufffb\\u{110bd}\\u{110cd}\\u{13430}-\\u{1343f}\\u{1bca0}-\\u{1bca3}" +
  "\\u{1d173}-\\u{1d17a}\\u{e0000}-\\u{e007f}\\u{e0100}-\\u{e01ef}]";
// eslint-disable-next-line no-misleading-character-class -- every listed code point is matched on its own and removed
const INVISIBLE = new RegExp(INVISIBLE_SOURCE, "gu");
/** v10: the combining-mark blocks for symbols and extended diacritics, removed everywhere. */
// eslint-disable-next-line no-misleading-character-class -- every listed code point is matched on its own and removed
const COMBINING_SYMBOLS = /[\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]/gu;
/** v10: any combining mark written over ASCII text (keycaps "9\ufe0f\u20e3", "9\u0e31"); Indic text keeps its marks. */
const MARKS_AFTER_ASCII = new RegExp(`(?<=[\u0020-\u007e])[${MARKS}]+`, "gu");
/**
 * v10: between digits only ASCII letters, currency symbols and commas keep numbers apart; every other character
 * (punctuation, symbols, emoji, letters of other scripts) separates digit groups like a space ("98765*43210",
 * "98765 🙂 43210" are one number). Prices with currency symbols and comma-separated price lists stay apart.
 */
export const NON_BREAKER_SOURCE = `[^a-z0-9+, ${CURRENCY}]`;
const NON_BREAKER = new RegExp(NON_BREAKER_SOURCE, "gu");
/** v10: a currency symbol between two digits ("98765$43210") separates them; before or after an amount it does not. */
const CURRENCY_BETWEEN_DIGITS = new RegExp(`(?<=[0-9]) *[${CURRENCY}]+ *(?=[0-9])`, "gu");
// v11: only a letter written directly between digits ("98765x43210"); with spaces around it ("m8 m9 m10 ...", item
// labels) it is an ordinary word.
export const LETTER_BETWEEN_DIGITS_SOURCE = "(?<=[0-9])[a-z](?=[0-9])";
const LETTER_BETWEEN_DIGITS = new RegExp(LETTER_BETWEEN_DIGITS_SOURCE, "g");
const TLD = "com|in|net|org|co|me|io|app|link|ly|gg|xyz|info|site|online|bio";
/** Ordinary words that end a sentence before an unspaced full stop ("call me.In the evening"), never a domain. */
const NOT_DOMAINS =
  "me|you|i|it|is|am|at|on|in|so|ok|us|we|he|she|go|do|no|to|up|and|the|time|here|there|now|then|bye|yes|hi|" +
  "see|call|text|later|soon|morning|evening|night|today|tomorrow";
const PROVIDERS = "gmail|yahoo|ymail|outlook|hotmail|rediffmail|icloud|protonmail";
const END = "(?![a-z0-9])";

// v9: numbers are read as digit groups ("#" marks where a separator was). A mobile number may start and end at any
// group boundary, so stray digits around it ("at 7 9876543210", "9876543210 5", "1-9876543210") no longer hide it.
// v11: a "#" (a separator between digit groups) starts or ends a number only next to a single stray digit, so a match
// can no longer begin or end inside a list of amounts ("700 800 900 1000" is not "8009001000").
export const MOBILE_SOURCE =
  "(^|[^0-9#]|(^|[^0-9#])[0-9]#)(\\+?9#?1#?|0#?)?[6-9](#?[0-9]){9}([^0-9#]|$|#[0-9]([^0-9#]|$))";
const INTERNATIONAL = /(\+|(^|[^0-9])00)[0-9]{9,14}/;
export const LANDLINE_SOURCE =
  "(^|[^0-9#]|(^|[^0-9#])[0-9]#)0#?[1-9](#?[0-9]){9}([^0-9#]|$|#[0-9]([^0-9#]|$))";
const SPOKEN_DIGITS = new RegExp(`((^|[^a-z0-9])(${DIGIT_WORDS})${END}[\\s,.-]*){7,}`);
/** v10: three or more spoken digits in a row, and each spoken digit word with its digit. */
export const SPOKEN_RUN_SOURCE = `((^|[^a-z0-9])(${DIGIT_WORDS})${END}[ ,.-]*){3,}`;
export const SPOKEN_WORD_SOURCES: [string, string][] = [
  ["zero|shunya|sunya|oh", "0"],
  ["one|ek", "1"],
  ["two|do", "2"],
  ["three|teen", "3"],
  ["four|chaar|char", "4"],
  ["five|paanch|panch", "5"],
  ["six|chhe|chhah|chah", "6"],
  ["seven|saat", "7"],
  ["eight|aath", "8"],
  ["nine|nau", "9"],
];
/**
 * v11: a spoken digit word written next to a digit, with or without a space or punctuation ("nine 8", "nine8765",
 * "98765 four"). Then every spoken digit word is read as its digit, also when glued to digits.
 */
export const SPOKEN_NEAR_DIGIT_SOURCE = `(^|[^a-z])(${DIGIT_WORDS})(?![a-z])[ ,.-]*[0-9]|[0-9][ ,.-]*(${DIGIT_WORDS})(?![a-z])`;
const EMAIL = /[a-z0-9._%+-]{2,}@[a-z0-9-]{2,}/;
// A plain full stop counts as the "dot" only when the TLD follows it directly ("gmail.com"), never across a space:
// "Meet me at Starbucks. In 10 minutes" is a sentence, not an address.
const EMAIL_SPELLED = new RegExp(
  "[a-z0-9._%+-]{2,}\\s*(\\(at\\)|\\[at\\]|\\{at\\}|\\sat\\s|\\sat the rate\\s)\\s*[a-z0-9-]{2,}" +
    `(\\s*(\\(dot\\)|\\[dot\\]|\\{dot\\}|\\sdot\\s)\\s*|\\.)(com|in|net|org|co|me|io)${END}`,
);
// "at gmail" is an address only after @, after a username-like word (digits, "_" or an inner dot) or after mail/id
// words. "I work at Yahoo" and "Engineer at Outlook" name employers.
const EMAIL_PROVIDER = new RegExp(
  `(^|[^a-z0-9])@\\s*(${PROVIDERS})${END}` +
    `|(^|[^a-z0-9._%+-])[a-z][a-z0-9_%+-]*([0-9_]|\\.[a-z])[a-z0-9._%+-]*\\s+at\\s+(${PROVIDERS})${END}` +
    `|(^|[^a-z0-9])(e-?mail|mail|id)(\\s+(me|it|us))?\\s+(at|on|pe)\\s+(${PROVIDERS})${END}`,
);
const HANDLE = /(^|[^a-z0-9])@[a-z0-9_.]{3,}/;
// Bracketed "(dot)" and "[dot]" are always spelled-out addresses. The bare word "dot" counts only before com, net or
// org and not after an ordinary word: "the dot in the photo" and "polka dot co-ord" are not links.
const LINK = new RegExp(
  `(https?://|www\\.|(^|[^a-z0-9])(?!(${NOT_DOMAINS})\\.)[a-z0-9-]+\\.(${TLD})${END}` +
    `|(^|[^a-z0-9])[a-z0-9-]{2,}\\s*(\\(dot\\)|\\[dot\\])\\s*(com|in|net|org|co|me|io|app)${END}` +
    `|(^|[^a-z0-9])(?!(${NOT_DOMAINS}|an|polka)\\s)[a-z0-9-]{2,}\\s+dot\\s+(com|net|org)${END})`,
);
const APPS = new RegExp(
  "(^|[^a-z0-9])(whats ?app|whatsap|watsapp|watsap|wtsp|telegram|t\\.me|wa\\.me|insta(gram)?|insta id|ig id|" +
    "snap ?chat|snap id|facebook (id|pe|par|profile)|fb id|signal app|skype|discord|imo app|line id|wechat|kik|" +
    "paytm|phone ?pe|gpay|google ?pay|upi( id)?|bhim|" +
    // v4: misspellings and more apps
    "tele ?gram|telegarm|telegrm|telgram|teligram|telegaram|tlgrm|snpchat|snapcht|snapchet|instagaram|instgram|" +
    `whtsapp|whtsap|whatsaap|watsaap|vatsap|viber|botim)${END}` +
    // v4: shorthands only with a handle ("tg asha_r", "ig: asha.reads")
    "|(^|[^a-z0-9])(tg|tele|snap|sc|ig|wa|insta|telegram|snapchat)\\s*[:=,-]?\\s*@?[a-z][a-z0-9]*([._][a-z0-9]+|[0-9]+)" +
    // v6: Hinglish "on WhatsApp/Telegram/Instagram/Snapchat" ("wa pe aao"); "tele pe" stays TV
    `|(^|[^a-z0-9])(wa|tg|ig|insta|snap) (pe|par)${END}` +
    // v5: after on/pe/par/via: tg, snap, ig, wa and "the gram"; "tele" only after a contact verb ("tele" is TV)
    `|(^|[^a-z0-9])(on|pe|par|via) (tg|snap|ig|wa|the ?gram)${END}` +
    `|(^|[^a-z0-9])(chat|talk|message|msg|text|ping|dm|add|find|contact|reach|baat)( me| karo| kar| karte| karna)? (on|pe|par|via) tele${END}` +
    // v5: "snap me" / "tg me" as a verb, but not "snap me a photo of the menu"
    `|(^|[^a-z0-9])(snap|tg) (me|kar|karo|karna|kardo)${END}` +
    `(?! (a |an |the |this |that |some |your |ur |my )?(photo|pic|picture|selfie|image|menu|video|view|shot)s?(?![a-z0-9]))`,
);
const ASK = "do|dedo|de do|de|bhejo|bhej do|batao|bata do|send|share|please|pls|plz|milega|chahiye|dena";
const PHRASES = new RegExp(
  `(^|[^a-z0-9])((mobile|phone|contact|cell|whatsapp|watsapp) ?(no(?![a-z0-9-])|num|number|nmbr|nambar|numbr)${END}` +
    `|(my|mera|meri|mere|apna|apni|your|tera|tumhara|aapka|apka) ?(num|number|nmbr|nambar|numbr)${END}` +
    `|(my|mera|meri|mere|apna|apni|your|tera|tumhara|aapka|apka) no\\.? ?(${ASK}|kya hai|hai kya|kya|\\?)` +
    `|number ?(${ASK})${END}|contact (karo|karna|kar lo|details|info)${END}` +
    `|(call|text|msg|message|ping) me (on|at)${END}` +
    // v5: "add/follow/reach me on ..." unless it is something in the app ("follow me on the map")
    `|(add|follow|reach) me (on|via|pe|par)${END}` +
    "(?! (the |this |that |a |an )?(in-app |in app )?(map|maps|booking|bookings|app|rentmate|platform|chat|call|video|list|calendar|location|route|way)(?![a-z0-9]))" +
    // v5: moving the chat off the platform, but not "outside the app store" or "without the app glitches"
    "|(talk|chat|baat|continue|deal|pay|payment|book|booking|meet|contact|connect|move)( directly| direct)? " +
    `(outside|off|without|bina) (the |this |of the )?(app|platform|rentmate)${END}` +
    "(?! ?(store|stores|glitch|glitches|issue|issues|bug|bugs|update|updates|crash|crashes|problem|problems|error|errors|notification|notifications|ui|design)(?![a-z0-9]))" +
    `|(app|rentmate|platform) (ke|se) bahar${END}` +
    // v5: "personal" only with possession or a move ("my personal number", "move to personal chat")
    `|(my|your|ur|mera|meri|apna|apni|tera|tumhara|aapka|apka) personal (chat|id|contact|number|no|account|dm)${END}` +
    `|(to|on|in|into|pe|par) (a |my |your )?personal (chat|dm|id)${END}` +
    `|personal (id|contact|number)${END})` +
    // v14 (review): "नंबर" alone is no longer refused ("मेट्रो गेट नंबर 2 पर हूँ"); it is read as "number", and
    // "number दो" (give the number) is refused.
    "|number ?दो(?![ऀ-ॿ])|व्हाट्सएप|व्हाट्सऐप|वॉट्सऐप|इंस्टा|टेलीग्राम|ईमेल|ई-मेल",
);

// v6-v8: direct payment or booking, and "pay me directly", count as moving off the platform (also written together:
// "directpayment", plural: "direct payments"). v8: such a phrase is exempt only when its whole sentence unit is an
// in-app payment sentence, matched from start to end against short lists of allowed words:
//   [greeting] [lead-in] PHRASE [up to 3 words] IN-APP [noun] [time] [state] [courtesy] [. ! ?] [emoji] [follow-up]
// e.g. "Hi! Can I pay you directly via the RentMate app?", "Is direct booking possible in the app on Sunday?". A word
// outside the lists anywhere in the unit ("I hate ...", "Cash beats ...", "... sucks", "... ? nope", 🙃) means no
// exemption, so negative, rejecting, sarcastic and dismissive wording needs no list of its own. A unit is one message,
// or in the split check all of the sender's consecutive messages until someone else replies (MESSAGE_BOUNDARY), so
// punctuation cannot split a remark off. A negation of the app anywhere ("not through the app") still cancels every
// exemption. docs/CONTACT_FILTER_POLICY.md. The database (private.contact_exempt_unit) uses the same strings.
const DIRECT_PHRASE =
  "((pay|paying)( to)?( ?(me|you))? ?(direct|directly)|directly (pay|paying)( to)? (me|you)|direct ?(payments?|pay|deals?|" +
  "bookings?|contact))";
// v9/v10: misspellings of "direct" (also with a space or one letter missing: "di rectly", "direcly", "diretly",
// "derectly", "directy") and "payment" ("paymnt", "pymt"), "pay to me directly", "pay directly to me", "pay mee", and
// paying in cash, in person or "straight" (not "straight away") count. Only the exact spellings in DIRECT_PHRASE can be
// exempt, so "Can I pay you dirrectly in the app?" is refused and the member is asked to rephrase.
const DIR = "d ?[iey1!l|]? ?r+ ?[e3i]* ?c+ ?t+";
const DIR_ADV = `(${DIR}(ly|lly|li|ley|ely|y)?|d[iey1!l|]?r+[e3i]+(c+|t+)(ly|lly|li|ley)|d[iey1!l|]?r+[e3i]+c+l+t+(y|i|ey))`;
const PAYMENT_WORD = "(payments?|paymnts?|pymnts?|pymts?|paymts?|paymants?|paymets?|paiments?|pmts?)";
export const DIRECT_SOURCE =
  "(^|[^a-z0-9])(" +
  `(pay|paying|py|pai)( to)? ?(me|mee|you|u|yu)? ?(${DIR_ADV}|outside|offline)` +
  "|(pay|paying|py|pai) ?(me|mee|you|u|yu) ?(cash|in cash|by cash|via cash|with cash|personally|in person|by hand|" +
  "in hand|straight(?! (away|from|through|thru|via|in|on|using|to the app)(?![a-z])))" +
  `|(pay|paying|py|pai) ${DIR_ADV} (to )?(me|you|u)` +
  `|${DIR_ADV} (pay|paying|py|pai)( to)? ?(me|mee|you|u|yu)(?! back(?![a-z]))` +
  `|(me|mujhe|mujhko|mereko) ${DIR_ADV} (pay|payment|paise|paisa)` +
  `|${DIR} ?(${PAYMENT_WORD}|pay|deals?|bookings?|contact))${END}`;
const DIRECT = new RegExp(DIRECT_SOURCE);
/**
 * v9/v10: arrangements that take the booking or its payment off RentMate: avoiding its fee, cancelling for cash, paying
 * in cash or by bank transfer, settling privately or off-app, not telling RentMate. A question about a fee inside the
 * app ("Is there a cancellation fee?", "Can I avoid the booking fee if I book early?") is not one of these.
 */
export const FEE_AVOIDANCE_SOURCE =
  "(^|[^a-z0-9])(" +
  "(skip|skipping|bypass|bypassing|dodge|dodging|evade|evading|escape|cut out|get around|work around)( paying)?" +
  "( the| any| all| their| its| those| these| that)?( rentmate's| rentmate| app's| app| platform's| platform)?" +
  "( service| booking| platform| app)? (fees?|commissions?|cut|margin|percentage|middle ?man|middlemen)" +
  "|cut out (the )?(app|platform|rentmate)" +
  "|(without|minus|free of|w/o|bina) (the )?(rentmate|app|platform)('s)? (fees?|commissions?|cut|charges?)" +
  "|no (rentmate|app|platform)('s)? (fees?|commissions?|cut)( [a-z']+){0,3} (if|this way|that way|outside|directly|" +
  "offline|in cash|cash|between us)" +
  "|(why|don't|dont|do not|never|no need to|no point in) (give|giving|pay|paying)( to)? (rentmate|the app|the " +
  "platform|app|platform)( a| any| their| its| the)?( [0-9]+ ?%| percent| commissions?| fees?| cut| a single rupee)" +
  "|cancel[a-z]*( [a-z']+){0,4} (booking|request|it)[,.;:!]?( [a-z',]+){0,4} ((pay|give|hand)( you| u| me)?( the| in|" +
  " by| with)? )?cash(?! ?back)" +
  "|cancel[a-z]*( (it|this|that|the booking|booking|the request|request))?( and| &|,)( then)? (pay|give|send|" +
  "transfer)( it)? (me|you|u)(?! back)" +
  "|(give|pay|hand)( you| u| me)?( the| in)? cash[,.;:!]?( [a-z',]+){0,4} cancel" +
  "|cancel[a-z]*( [a-z',.]+){0,8} (pay|give|hand)( you| u| me)?( the| in| by| with)? cash(?! ?back)" +
  "|cancel (karo|kar do|kardo|kar dena|kar ke|karke|kar)( aur| and|,)?( [a-z]+){0,2} cash" +
  "|cash only[,.;:!]? (no|not|without) (the )?(app|rentmate|platform|online)" +
  "|(no|not|without) (the )?(app|rentmate|platform)[,.;:!]? (only )?cash(?! ?back)" +
  "|(settle|settling|sort|sorting|handle|handling|arrange|arranging|manage|managing|figure|work)( (it|this|that|" +
  "things|everything))?( (out|up))?( (the )?(payment|payments|money|rest|amount))?( (out|up))?( (later|directly|separately|" +
  "personally))? (between us|between ourselves|among ourselves|privately|in private|offline|outside|off-app|off " +
  "the (app|platform))" +
  "|(pay|paying|payment|payments|transaction|transact)( it| this| that| the rest| everything| the payment| directly|" +
  " privately)? (outside|offline|off-app|offapp|off the (app|platform)|off platform|privately|in private|between " +
  "ourselves)" +
  "|(deal|dealing) (outside|offline|off-app|offapp|off the (app|platform)|off platform|privately|in private)" +
  "|(payment|payments|money|cash)( [a-z]+)? (only )?between us (only|directly|privately|please)|only between us" +
  "|(transfer|send|give|hand|pay)( me| you| u)?( the| your| my)? (money|amount|payment|cash)( to me| to you| to u)? " +
  "(directly|personally|in person|in cash|in hand|outside|offline)" +
  "|(pay|give|hand|send)( the)? (cash|money|amount|payment) (to me|to you|to u)" +
  "|(transfer|send|pay|deposit)( it| the money| money| the amount| amount)?( to| into| in)? (my|your|ur|mera|meri) " +
  "(bank|account|a/c|acc)" +
  "|cash (on|at|when|after|upon) (the day|meeting|the meeting|the spot|spot|arrival|we meet|i arrive|you arrive)" +
  "(?! for (the )?(parking|auto|cab|taxi|tickets?|food|snacks|entry|tolls?|petrol|fuel|metro|bus|tips?)(?![a-z]))" +
  "|(i|we) (only |just |prefer to |would rather )?(take|accept|want|prefer) (cash|upi|gpay|bank transfer)( " +
  "only)?(?! (for|at|to pay|from|back)(?![a-z]))" +
  // v11: "need" only with "only", a payment in cash, or cash from the other person ("We need cash. Any ATM?" is fine).
  "|(i|we) (only |just )?need (cash|upi|gpay|bank transfer) only" +
  // v12: "i need cash payment", "we want upi payment only".
  "|(i|we) (only |just )?(need|want|prefer|take|accept) (cash|upi|gpay|bank transfer) (payment|payments)" +
  "|(i|we) (only |just )?need (the |your )?(payment|money|amount|it|rest|balance) (in|by|as) cash" +
  "|(i|we) (only |just )?need cash (from|frm) (you|u)" +
  "|(tip|tips|tipping) (me|you|u) ?(in|by|with) cash" +
  "|(pay|give)( me| you| u)?( the)? (rest|balance|remaining|extra|extra hours?|difference|remainder|tip|tips)( " +
  "amount)? (in|by|with|as) cash" +
  "|(not|never|don't|dont|do not|stop|no need to) (use|using) (the )?(app|rentmate|platform) (for|to) (the )?(pay|" +
  "payment|payments|paying|booking)" +
  "|(don't|dont|do not|no need to|let's not|lets not|never) book (through |via |on |with |in )?(the )?(app|" +
  "rentmate|platform)(?!'s)" +
  "|(don't|dont|do not|no need to|never) (tell|inform|let|report)( to)? (rentmate|the app|the platform|support)" +
  "|skip(ping)? (the )?(app|rentmate|platform)(?!'s| (tour|intro|tutorial|onboarding|walkthrough|update|updates|ads?)" +
  "(?![a-z]))" +
  "|off the books" +
  "|(do|take|move|keep|doing|taking) (it|this|things|the chat|the deal|the payment|everything) (off-app|offapp|off " +
  "the (app|platform))" +
  `|off-app|offapp)${END}`;
const FEE_AVOIDANCE = new RegExp(FEE_AVOIDANCE_SOURCE);
/**
 * v10: "avoid" or "save on" a fee is refused only as a suggestion to the other person ("let's avoid the commission",
 * "avoid rentmate fees") or together with an off-platform means (cash, directly, UPI, between us); otherwise it is a
 * question about the app ("Can I avoid the booking fee if I book early?").
 */
export const FEE_SOFT_SOURCE =
  "(^|[^a-z0-9])(avoid|avoiding|save on|saving on)( paying)?( the| any| all| that| those)?( rentmate's| rentmate| " +
  `app's| app| platform's| platform)?( service| booking| platform| app)? (fees?|commissions?|cut|margin|percentage)${END}`;
export const FEE_SOFT_CONTEXT_SOURCE =
  "(^|[^a-z0-9])(let's|lets|we can|we could|we'll|we will|why not|how about|you can|u can|just|better to|easier to)" +
  "( [a-z']+){0,2} (avoid|save)|^ ?(avoid|save on) |(^|[^a-z0-9])(cash|directly|outside|offline|off-app|offapp|gpay|" +
  `upi|paytm|bank transfer|between us|between ourselves)${END}`;
const FEE_SOFT = new RegExp(FEE_SOFT_SOURCE);
const FEE_SOFT_CONTEXT = new RegExp(FEE_SOFT_CONTEXT_SOURCE);
/** v10: a complaint about RentMate's cut together with paying the other person ("rentmate takes too much, pay me"). */
export const COMPLAINT_SOURCE =
  "(^|[^a-z0-9])(rentmate|the app|the platform|app|platform) (takes|charges|keeps|eats)( way| far| so)? (too much|" +
  "a lot|so much|a big cut|a huge cut|[0-9]+ ?%)";
export const COMPLAINT_PAY_SOURCE =
  "(^|[^a-z0-9])((pay|give|send|transfer)( it)? (me|you|u)(?! (back|through|via|in|on)(?![a-z]))|cash|directly)" +
  END;
const COMPLAINT = new RegExp(COMPLAINT_SOURCE);
const COMPLAINT_PAY = new RegExp(COMPLAINT_PAY_SOURCE);
/**
 * v10: bank details or a bank transfer, unless it is about the app's wallet and names no one to pay. v11: "bank
 * account" alone is a weak mention ("my bank account was debited twice", "my bank account got blocked"): refused only
 * with a transfer to a person or a request for someone's account (BANK_PERSONAL).
 */
export const BANK_SOURCE =
  "(^|[^a-z0-9])(bank transfer|account number|account no|a/c no|neft|imps|rtgs|ifsc|wire transfer|" +
  `account transfer)${END}`;
export const BANK_WEAK_SOURCE = `(^|[^a-z0-9])(bank account|bank details|account details|bank a/c)${END}`;
/**
 * v12: a bank account named together with a request or a transfer is refused: asking for or offering someone's account
 * ("bank account de do", "share bank account", "ur bank account?", "which bank account should I send to?") or moving
 * money into an account ("transfer to bank account", "bank account pe transfer kar do"). Otherwise a mention of a bank
 * account is allowed only about one's own account and its problems or a refund ("my bank account was debited twice",
 * "refund to my bank account please") or about the app (BANK_IN_APP).
 */
export const BANK_REQUEST_SOURCE =
  "(^|[^a-z0-9])((your|ur|yr|tera|teri|tumhara|tumhari|aapka|aapki|apka|apki|apna|apni|his|her|their)( [a-z']+){0,2} " +
  "(bank|account|a/c)" +
  "|(bank account|bank details|account details|bank a/c)( [a-z']+){0,2} (de|do|dedo|de do|dena|bhejo|bhej|bhej do|" +
  "batao|bata do|share|send|chahiye|milega|number|no|details|kya hai|hai kya)" +
  "|(share|send|give|drop|tell|batao|bhejo|need|want|chahiye|get|provide)( me| us)?( the| your| ur| yr| my| a)? (bank " +
  "account|bank details|account details|bank a/c)" +
  "|(transfer|send|deposit|pay|put|bhej|bhejo|daal|dal|wire|move)( [a-z']+){0,3} (to|into|in|on|me|mein|pe|par)( [a-z']+)" +
  "{0,2} (bank account|bank a/c|account|a/c)" +
  "|(bank account|bank a/c|account|a/c)( me| mein| pe| par| main)( [a-z']+){0,2} (transfer|bhej|bhejo|daal|dal|pay|" +
  "kar|karo|deposit)" +
  "|(which|what|kaun sa|kaunsa|konsa|kon sa|kis)( [a-z']+){0,2} (bank account|bank|account|a/c))" +
  END;
export const BANK_BENIGN_SOURCE =
  "(^|[^a-z0-9])(debited|deducted|charged|blocked|block ho gaya|block hai|frozen|freeze|hacked|failed|declined|refund|" +
  "refunded|refunds|reversed|credited back|wapas|kat gaya|katt gaya|statement|balance|otp|linked)" +
  END;
export const BANK_IN_APP_SOURCE = `(^|[^a-z0-9])(app|rentmate|wallet|tokens?|top ?up|recharge|refund)${END}`;
export const BANK_PERSONAL_SOURCE =
  "(^|[^a-z0-9])((pay|send|transfer|give|deposit|put)( it| the money| money| the amount| amount)? (me|you|u|to me|" +
  "to you)|(to|into|in|on) (my|your|ur|mera|meri|apna|apni) (bank|account|a/c|acc)|(my|your|ur|mera|meri|apna|apni) " +
  "(bank|account|a/c|acc) (details|number|no|info|pe|par|me|mein)|(share|send|give|bhejo|batao|de do|dedo|tell me)" +
  "( me| us)? (your|ur|my|apna|apni|tera|tumhara|aapka|apka) (bank|account|a/c)|(what's|whats|what is|kya hai) (your|" +
  `ur|tera|tumhara|aapka|apka) (bank|account|a/c))${END}`;
const BANK = new RegExp(BANK_SOURCE);
const BANK_BENIGN = new RegExp(BANK_BENIGN_SOURCE);
const BANK_PERSONAL = new RegExp(BANK_PERSONAL_SOURCE);

// v13 bank and cash intent (contactRules). Words shared by the patterns below.
const B_PERSON =
  "your|ur|yr|urs|yours|tera|teri|tere|tumhara|tumhari|tumhare|aapka|aapki|aapke|apka|apki|apke|uska|uski|uske|his|her|their";
const B_FIRST = "my|mera|meri|mere|apna|apni|apne|our|hamara|hamari|hamare|humara|humari|humare";
const B_NAMES =
  "sbi|hdfc|icici|axis|kotak|pnb|bob|canara|idfc|indusind|yes bank|union bank|bank of baroda|baroda|federal bank|idbi|" +
  "rbl|au bank|boi|central bank|indian bank|uco|iob|bandhan";
const B_ACC = "account|accounts|acount|accnt|acct|acc|a/c|khata|khaata|khate|khaate";
const B_BANKY = `bank|banks|banking|bank's|${B_NAMES}`;
/** A bank term: "bank", a bank's name, "bank account" and its spellings, "a/c", "khata". */
const B_TERM = `(${B_BANKY})( (${B_ACC}))?|${B_ACC}`;
/** A bank term without the bare word "account" (an app account): for requests. */
const B_ASK_TERM = `(${B_BANKY})( (${B_ACC}))?|acount|accnt|acct|acc|a/c|khata|khaata`;
/**
 * v13: account details asked for or given: "bank info please", "banking details?", "acc no bhejo", "bank detail
 * bhejna", "sbi account number". Allowed only about one's own account with a problem, a refund or the app.
 */
export const BANK_DETAILS_SOURCE =
  `(^|[^a-z0-9])(${B_TERM})( [a-z]+)? ?(details?|dtls|deets|info|information|no[.]?|nos|number|num|nmbr|numbr)` +
  "(?![a-z0-9])(?! (longer|more|one|problem|issue|issues|money|balance|access|need|worries)(?![a-z]))";
/**
 * v13: a request for a bank account: "send bank acount", "bank accnt bhejo", "bank acc de do", "share bank account",
 * "bank account please"; and a short question that is only the bank term ("bank account?", "ur acc?").
 */
export const BANK_ASK_SOURCE =
  "(^|[^a-z0-9])((share|send|give|drop|tell|batao|bata|bhejo|bhej|bhejna|bhejdo|dedo|dena|dijiye|dijie|dede|provide|" +
  `forward|text|dm|post|type|likh|likho|whatsapp)( me| us)?( [a-z']+){0,2} (${B_ASK_TERM})` +
  `|(${B_ASK_TERM})( [a-z']+){0,2} (de|do|dedo|de do|dena|de dena|bhejo|bhej|bhejna|bhej do|bhejdo|batao|bata do|share|` +
  "send|chahiye|milega|please|pls|plz|kya hai|hai kya|dijiye|dede|dedena))(?![a-z0-9])" +
  `|^((hi|hey|ok|okay|and|bhai|bro|sir|ji|dear|so)[ ,.!]*)*((${B_PERSON}) )?(${B_ASK_TERM})( (details?|no|number|info))? ?[?]`;
/** v13: someone else's bank or account details ("ur acc details", "your bank", "tera khata", "your SBI"). */
export const BANK_THEIRS_SOURCE =
  `(^|[^a-z0-9])(${B_PERSON})( [a-z']+)? ((${B_BANKY})( (${B_ACC}))?|(${B_ACC}) ?(details?|dtls|info|no|number)|a/c|` +
  "khata|khaata|khate|ifsc|upi)" +
  // Hindi puts the possessive after: "kis bank me account hai tumhara?".
  `|(^|[^a-z0-9])(${B_BANKY}|${B_ACC})( [a-z']+){0,3} (tumhara|tumhari|tumhare|tera|teri|tere|aapka|aapki|aapke|apka|` +
  "apki|apke)(?![a-z0-9])";
/**
 * v13: money moved into someone's account: "send money to my SBI acc", "pay to my HDFC account", "transfer kar dunga
 * tere account mein", "mere account me daal do".
 */
const B_MOVE =
  "send|sending|transfer|transferring|pay|paying|deposit|put|daal|dal|daalo|dalo|daal do|dal do|bhej|bhejo|credit|wire|" +
  "move|jama|dunga|dungi|doonga|dedunga|dedungi|de dunga|de dungi|kar dunga|kar dungi|karunga|karungi|kar dena|kardena";
export const BANK_MOVE_SOURCE =
  `(^|[^a-z0-9])((${B_MOVE})( [a-z']+){0,4} (to|into|in|on|me|mein|main|mai|pe|par|ko)( [a-z']+){0,2} ` +
  `((${B_FIRST}|${B_PERSON}|${B_NAMES})( [a-z']+)? )?(${B_TERM})` +
  `|(${B_MOVE})( [a-z']+){0,3} (${B_FIRST}|${B_PERSON})( (${B_NAMES}))? (${B_TERM})( me| mein| main| mai| pe| par| ko)` +
  `|((${B_FIRST}|${B_PERSON})( (${B_NAMES}))? )?(${B_TERM})( me| mein| main| mai| pe| par| ko)( [a-z']+){0,2} ` +
  `(${B_MOVE}))(?![a-z0-9])`;
/** v13: money sent straight to the other person: "money transfer kar dunga directly", "seedha paise bhej dunga". */
export const MONEY_DIRECT_SOURCE =
  "(^|[^a-z0-9])((money|paise|paisa|payment|amount|rupees)( [a-z']+)? (transfer|bhej|bhejunga|bhej dunga|send|de dunga|" +
  "dunga|kar dunga|karunga)( [a-z']+){0,3} (directly|direct|seedha|sidha|personally|alag se)|(seedha|sidha) (transfer|" +
  "bhej|bhejo|pay|payment|paise|paisa))(?![a-z0-9])";
/** v13: one's own account named (for the refund exemption). */
export const BANK_OWN_SOURCE = `(^|[^a-z0-9])(${B_FIRST})( [a-z']+)? (${B_TERM})(?![a-z0-9])`;
/** v13: the app, its wallet, settings or a refund named (BANK_IN_APP_SOURCE plus settings and profile). */
export const BANK_APP_SOURCE = `(^|[^a-z0-9])(app|rentmate|wallet|tokens?|top ?up|recharge|refund|settings|profile)${END}`;
export const BANK_REFUND_SOURCE = "(^|[^a-z0-9])(refund|refunds|refunded|refunding)(?![a-z0-9])";
/**
 * v13: the app named as what to go around: "instead of the app", "app ka fee bachega", "save the commission". A
 * mention of the app then never makes a bank transfer an in-app payment.
 */
export const OFF_APP_SOURCE =
  "(^|[^a-z0-9])((instead of|rather than|outside|without|bypass|skip|avoid|no need for|not through|not via|not on|" +
  "not in|bina)( [a-z']+){0,3} (the |this )?(app|rentmate|platform)" +
  "|(app|rentmate|platform)( ka| ki| ke|'s)?( [a-z']+){0,2} (fee|fees|commission|charges?|cut)( [a-z']+){0,2} (bach|" +
  "bachega|bachegi|bachenge|bachao|bach jayega|save|saved|avoid|nahi|nhi|mat)" +
  "|(fee|fees|commission|charges?|cut)( [a-z']+){0,2} (bach|bachega|bachegi|bachenge|bachao|bach jayega|save|saved|" +
  "avoid))(?![a-z0-9])";
/**
 * v13: paying or taking cash from the other person: "cash dedunga milne pe", "cash only please", "I'll pay in cash",
 * "cash chalega?", "I prefer cash", "give me cash". Not cash for something else ("I want to pay in cash for my coffee",
 * "I'll bring cash for the auto when we meet"), "We need cash. Any ATM nearby?", "I don't carry cash" or "cashback".
 */
const CASH_WORD = "(cash|nakad|nagad|nakd)(?! ?back)";
export const CASH_SOURCE =
  "(^|[^a-z0-9])(" +
  `${CASH_WORD}( [a-z']+)? (only|dedunga|dedungi|de dunga|de dungi|dunga|dungi|doonga|de dena|dedena|denge|dedenge|` +
  "de denge|payment|karunga|karungi|karenge|lunga|lungi|" +
  "le lunga|le lungi|loge|logi|le lena|lelena|chalega|chalegi|chalta|accepted|accept|in hand|haath me|hath me|de do|" +
  "dedo|please|pls|plz)" +
  `|(only|sirf|just) ${CASH_WORD}` +
  `|(settle|settling|deal|pay|paying)( it| this| up| the rest)? (in|with|by) ${CASH_WORD}(?! for)` +
  `|(can we|could we|let's|lets|shall we|we can|we could) (do|go with|go|use|pay) ${CASH_WORD}(?! for)` +
  `|(pay|paying|give|giving|hand|handing)( you| u| me)?( [a-z']+)?( in| by| with)? ${CASH_WORD}(?! for)` +
  `|(i|we) (only |just |would |will |'d |'ll )?(prefer|accept|take|want to pay|wanna pay)( [a-z']+)? ${CASH_WORD}(?! for)` +
  `|${CASH_WORD} (on|at|when|after|upon) (meeting|the meeting|the meet|meet|we meet|arrival|the spot|spot)(?! for)` +
  `|${CASH_WORD}( [a-z']+){0,2} (milne|milke|mil ke) (pe|par|ke baad)` +
  ")(?![a-z0-9])";
const BANK_DETAILS = new RegExp(BANK_DETAILS_SOURCE);
const BANK_ASK = new RegExp(BANK_ASK_SOURCE);
const BANK_THEIRS = new RegExp(BANK_THEIRS_SOURCE);
const BANK_MOVE = new RegExp(BANK_MOVE_SOURCE);
const BANK_OWN = new RegExp(BANK_OWN_SOURCE);
const MONEY_DIRECT = new RegExp(MONEY_DIRECT_SOURCE);
const BANK_REFUND = new RegExp(BANK_REFUND_SOURCE);
const BANK_APP = new RegExp(BANK_APP_SOURCE);
const OFF_APP = new RegExp(OFF_APP_SOURCE);
const CASH = new RegExp(CASH_SOURCE);

/**
 * v13: the bank and cash decision for one reading (the text, or the same text glued across messages). Refused:
 *  - a strong bank term (BANK_SOURCE: NEFT, IFSC, bank transfer ...) unless it is about the app's wallet, names no one
 *    to pay and nothing goes around the app (OFF_APP);
 *  - someone else's bank details, cash, and a request for a bank account, always;
 *  - account details, unless about one's own problem, a refund or the app;
 *  - money moved into an account ("send the refund to my bank account" too: refunds come through the app);
 *  - a request for a bank account, unless it is a refund to one's own account ("refund to my bank account please").
 */
function bankRefused(t: string): boolean {
  const off = OFF_APP.test(t);
  const theirs = BANK_THEIRS.test(t);
  if (BANK.test(t) && (off || BANK_PERSONAL.test(t) || !BANK_APP.test(t))) return true;
  if (theirs || CASH.test(t) || MONEY_DIRECT.test(t)) return true;
  if (BANK_MOVE.test(t)) return true;
  const refundOwn = BANK_REFUND.test(t) && BANK_OWN.test(t) && !off;
  if (BANK_ASK.test(t) && !refundOwn) return true;
  return BANK_DETAILS.test(t) && (off || !(BANK_BENIGN.test(t) || BANK_APP.test(t)));
}
// v14 (N5/N6): payment that leaves RentMate. Each source is one family of wording; paymentRefused combines them.
/**
 * v14: the app named only as the reason to leave it: it is broken, slow, failing or worse than paying outside ("bank
 * transfer kar deta hu, app me problem hai", "IMPS kar dunga, app chal nahi raha", "bank transfer is easier than the
 * app"). With a bank transfer, a payment service or cash this never counts as paying in the app.
 */
// v14 (review): also the wallet, top-up, checkout or payment gateway, and more ways of being broken ("acting up",
// "won't load", "fail ho raha", "atak raha", "chakkar"); and the trouble named after the problem ("declined on the
// app").
const TROUBLE_SUBJECT =
  "app|rentmate|platform|wallet|top ?-?up|recharge|checkout|payment gateway|gateway|payment page|server";
const TROUBLE_WORD =
  "problem|problems|issue|issues|error|errors|erroring|not working|isn't working|isnt working|not opening|" +
  "isn't opening|not loading|isn't loading|won't load|wont load|won't open|wont open|nahi chal|nhi chal|" +
  "chal nahi|chal nhi|na chal|nahi khul|nhi khul|khul nahi|down|slow|lagging|lag|laggy|acting up|failed|failing|" +
  "fails|fail ho|fail hora|fail hua|fail hai|crash|crashed|crashing|stuck|atak|atka|atki|atak raha|phas|phans|hang|" +
  "hanging|charging|charges|expensive|mehenga|mehnga|bekar|kharab|band|glitch|bug|buggy|declined|declining|" +
  "dikkat|dikat|pareshani|chakkar|jhanjhat|jhanjat|jhamela|lafda|broken|keeps crashing|keeps failing|kaam nahi kar|" +
  "kaam nhi kar|kaam nahi karta|nahi ho raha|nhi ho raha|nahi hora|nhi hora|nahi ho rha|nhi ho rha|hates|" +
  "malfunctioning|malfunction|borked|dhoka|dhokha|faltu|not accepting";
export const APP_TROUBLE_SOURCE =
  `(^|[^a-z0-9])((${TROUBLE_SUBJECT})('s|s)?( [a-z']+){0,3} (${TROUBLE_WORD})` +
  "|(problem|issue|error|dikkat|dikat)( [a-z']+){0,2} (in|with|on|me|mein) (the )?(app|rentmate)" +
  `|(declined|declining|failing|failed|fails|not working|stuck|erroring|crashing|crashed|lagging)( [a-z']+){0,3} ` +
  "(on|in|with) (the )?(app|rentmate|checkout|wallet)" +
  "|(easier|better|faster|cheaper|simpler|safer|sasta|aasan|asaan) (than|se) (the |this )?(app|rentmate|platform)" +
  "|(no|without|bina|not via|not through) (the )?(app|rentmate)" +
  "|(app|rentmate)( se)? (nahi|nhi|mat))(?![a-z0-9])";
/**
 * v14: a way to pay outside RentMate: payment services and transfers (PayPal, Venmo, Wise, Western Union ...), bank
 * instruments (cheque, demand draft, IBAN, SWIFT, routing or sort code, net banking, beneficiary, account holder,
 * passbook) and payment apps spelled out ("you pee eye", "jee pay"). Allowed only as a question about paying inside
 * the app ("Does the app accept PayPal?").
 */
/** v14 (second review, follow-up): UPI handles only a UPI ID has, and bank handles that follow an "@" in one. */
const UPI_HANDLES =
  "okaxis|okicici|oksbi|okhdfcbank|ybl|ibl|axl|apl|yapl|ptyes|ptaxis|pthdfc|ptsbi|waicici|wahdfcbank|waaxis|wasbi|" +
  "ikwik|upi|okbizaxis|jupiteraxis|naviaxis|superyes|abfspay|okhdfc";
const UPI_BANK_HANDLES =
  "paytm|axisbank|icici|sbi|hdfcbank|kotak|federal|indus|barodampay|pnb|cnrb|unionbank|boi|aubank|idfcbank|airtel|" +
  "jio|postbank|rbl|yesbank|dbs|freecharge|fam|slice|kbl|timecosmos|hdfc";
/**
 * Final review of v14 (F4): what stands for the "@" of a UPI ID: "@", a bracketed "@" or "at" ("(@)", "[at]", "{@}"),
 * or "at the rate" ("atrate", "at d rate").
 */
// Second review: any symbols around "@" or "at" ("<at>", "«at»", "*at*", "(( @ ))", "(at the rate)"), and "@@".
const UPI_AT_BRACKET = "[^a-z0-9 @]+";
const UPI_AT_WORD = "(@+|at ?(the |d |da |de )?rate( of)?)";
const UPI_AT = `(${UPI_AT_WORD}|${UPI_AT_BRACKET} ?(${UPI_AT_WORD}|at) ?${UPI_AT_BRACKET})`;
/** UPI handles that are never an ordinary word, for a handle with no "@" ("asha ybl"). */
const UPI_HANDLES_ONLY = UPI_HANDLES.split("|")
  .filter((h) => h !== "upi")
  .join("|");
export const PAY_SERVICE_SOURCE =
  "(^|[^a-z0-9])(paypal|pay pal|venmo|cash ?app|zelle|payoneer|skrill|western union|moneygram|money gram|remitly|" +
  "xoom|iban|swift code|swift no|swift number|swift bic|bic code|routing number|routing no|sort code|net ?banking|" +
  "internet banking|beneficiary|account holder|a/c holder|passbook|pass book|cheque|cheques|chq|demand draft|" +
  "bank draft|you ?pee ?eye|yu ?pee ?eye|u ?pee ?eye|jee ?pay|gee ?pay|g pay|phone ?pay|pay ?tm|" +
  // v14 (review): more services and apps, misspellings, VPA, money and postal orders, e-transfers.
  "(use|using|via|through|thru|on) cred|cred (se|pe|par|app|to send|to pay)|amazon ?pay|mobikwik|" +
  // v14 (second review): payment gateways and misspellings ("pay via stripe", "paypall", "pe pal" read from Devanagari).
  "stripe|razorpay|instamojo|cashfree|payu|ccavenue|paypa+l+|pay ?pall|pe ?pal|remit|remittance|mobi kwik|freecharge|free charge|bharat ?pe|bharat ?pay|apple ?pay|samsung ?pay|revolut|" +
  "airtel money|airtel payments? bank|jio ?money|interac|e ?-?transfer|etransfer|money order|postal order|vpa|" +
  "paytem|pay ?tem|fone ?pe|fone ?pay|gee ?pe|jee ?pe|yu ?pi ?ai|you ?pi ?ai|u ?pi ?ai|gugal ?pe|gugal ?pay|" +
  "(google|ji|jee|g) ?pe (kar|karo|kardo|kar do|kar dunga|bhej|bhejo|de|dedo|de do|se|pay|transfer))(?![a-z0-9])" +
  // v14 (second review, follow-up): a UPI ID with a spaced, full-width or bracketed @ ("asha @ okaxis", "asha (at)
  // okhdfcbank"), or "at" before a handle only a UPI ID has ("rahul9 at okicici").
  // Second review: a name starts at a token boundary (not after "_", "." or "-"), so "a_a_a_..." cannot backtrack.
  "|(^|[^a-z0-9._-])[a-z0-9._-]{2,} ?" +
  UPI_AT +
  " ?(" +
  UPI_HANDLES +
  "|" +
  UPI_BANK_HANDLES +
  ")(?![a-z0-9])" +
  "|(^|[^a-z0-9._-])[a-z0-9._-]{2,} at (" +
  UPI_HANDLES +
  ")(?![a-z0-9])" +
  // Final review of v14 (F4): a UPI-only handle with no "@" ("asha ybl"), and a bank handle after "at" when the name
  // has a digit, an underscore or a dot inside ("rahul9 at sbi", "asha.k at icici"; "I'm at sbi branch" is allowed).
  "|(^|[^a-z0-9._-])[a-z0-9._-]+ (" +
  UPI_HANDLES_ONLY +
  ")(?![a-z0-9])" +
  // Third review: a UPI-only handle after a symbol, "at" between symbols, or nothing, with no spaces ("asha.ybl",
  // "asha#ybl", "ashaybl", "asha.at.okaxis").
  "|[a-z0-9][^a-z0-9 ]{1,3}(at[^a-z0-9 ]{1,3})?(" +
  UPI_HANDLES_ONLY +
  ")(?![a-z0-9])" +
  // Fourth review: with nothing between, only handles that never end an ordinary word ("possibl", "maxl", "12apl").
  "|[a-z0-9](" +
  UPI_HANDLES_ONLY.split("|")
    .filter((h) => !["ibl", "apl", "axl", "yapl"].includes(h))
    .join("|") +
  ")(?![a-z0-9])" +
  "|(^|[^a-z0-9._-])(?=[a-z0-9._-]*([0-9_]|[.][a-z0-9]))[a-z][a-z0-9._-]* at (" +
  UPI_BANK_HANDLES +
  ")(?![a-z0-9])" +
  // A cheque mailed ("I'll mail you a check"), Paytm as "PTM".
  "|(^|[^a-z0-9])((mail|send|post|courier)( you| u)? (a|the) (check|cheque)|ptm (kar|karo|kar do|kardo|se|pe|me|" +
  "bhej|bhejo))(?![a-z0-9])" +
  // A cheque spelled "check" with a payment verb ("check bhej dunga"; "check kar lo" is to check something).
  "|(^|[^a-z0-9])check (bhej|bhejo|bhej dunga|de dunga|dunga|dungi|bana|bana dunga|likh|likh dunga|se pay|se " +
  "payment|de dena)(?![a-z0-9])" +
  // A demand draft as "DD" ("I'll make a DD in your name", "DD bana dunga").
  "|(^|[^a-z0-9])(dd( [a-z']+){0,2} (in your|in ur|in the name|bana|banwa|bhej|de dunga|ready)|(make|send|give|post)" +
  "( you)? (a|an|the) dd)(?![a-z0-9])" +
  // A cheque written in Devanagari ("चेक दे दूंगा", read as "chek"; "चेक कर लो" is "check it").
  "|(^|[^a-z0-9])chek (de|dunga|dungi|dena|de dunga|de dungi|dedunga|bhej|bhejo|bhejunga|bhej dunga|bana|likh|" +
  "se)(?![a-z0-9])" +
  "|(^|[^a-z0-9])(via|through|thru|on|using|by|with) wise(?![a-z0-9])" +
  "|(^|[^a-z0-9])wise( transfer| se| pe| par| account)(?![a-z0-9])";
/** v14: a QR code, scanner or payment link to pay with ("scan my QR code to pay", "QR bhejo", "I'll send a payment link"). */
export const PAY_QR_SOURCE =
  "(^|[^a-z0-9])((qr|q r|scanner|scan code)( code)?( [a-z']+){0,3} (bhej|bhejo|bhejna|bhej do|send|share|de do|dedo|" +
  "do|de|dena|pay|payment|paise|paisa)" +
  "|(my|mera|meri|apna|apni|your|ur|tera|tumhara|aapka|apka) (upi |payment |pay )?(qr|scanner)" +
  "|(scan|pay)( [a-z']+){0,3} (qr|scanner)( [a-z']+){0,3} (to pay|pay|payment|paise)" +
  "|(payment|pay|razorpay|upi|gpay|paytm|phonepe) link" +
  // v14 (second review): a QR code handed over ("here is the qr, pay", "sending my qr").
  "|(here is|here's|heres|sending|sent|attached|attaching|bhej raha|bhej diya|bhej di) (the |my |a |mera |meri )?" +
  "(qr|scanner)" +
  "|(qr|scanner)[ ,.]+(pay|scan|scan karo|scan kar lo)(?![a-z])" +
  // v14 (second review, follow-up): "qr attached", "scan karke pay karo", "scan this".
  "|(qr|scanner) (attached|bhej diya|bhej raha|bheja)|scan (karke|kar ke|karo|kar lo|this|it|and pay|to pay|n pay))" +
  "(?![a-z0-9])";
/** v14: paying in crypto ("crypto me pay karunga", "USDT bhej dunga", "bitcoin wallet address do"). */
export const PAY_CRYPTO_SOURCE =
  "(^|[^a-z0-9])((crypto|cryptocurrency|bitcoin|bitcoins|btc|usdt|usdc|tether|ethereum|eth|binance|bnb|dogecoin|" +
  "doge|xrp|ripple|solana|sol|matic|polygon|trx|tron|ltc|litecoin|monero|xmr|shib)( [a-z']+){0,3} (pay|payment|pe|" +
  "bhej|bhejo|bhej dunga|send|transfer|de dunga|dunga|karunga|kar dunga|karenge|address|wallet|lo|le lo|accept)" +
  // v14 (second review): crypto wallets and exchanges ("metamask pe bhej do").
  "|(metamask|trust wallet|coinbase|wazirx|coindcx|binance pay|phantom wallet)" +
  // v14 (second review, follow-up): an exchange account ("send to my binance id"), a coin that "works".
  "|(my|your|ur|mera|meri|tera|tumhara) (binance|coinbase|wazirx|coindcx|kucoin|bybit|okx|metamask|trust wallet)" +
  "|binance id" +
  "|(crypto|bitcoin|btc|usdt|usdc|eth|ethereum|tether|doge|bnb|xrp|solana|sol|matic|trx|ltc|litecoin|monero|xmr|" +
  "shib|shiba) (works|chalega|chalegi|ok hai|accepted|please|pls)" +
  "|(pay|payment|bhej|send|transfer)( [a-z']+){0,3} (in|via|with|through|me|mein) (crypto|bitcoin|btc|usdt|usdc|eth|" +
  "tether)" +
  "|wallet address" +
  // v14 (review): the verb first ("send usdt", "I accept ETH").
  "|(send|accept|accepts|take|takes|bhej|bhejo|le lo|lunga|want|prefer)( [a-z']+){0,2} (crypto|bitcoin|btc|usdt|" +
  "usdc|eth|ethereum|tether|doge|bnb|xrp|solana|sol|matic|trx|ltc|litecoin|monero|xmr|shib|shiba))(?![a-z0-9])";
/**
 * v14: money handed over in person: "paise haath me de dunga", "notes me de dunga", "rokda de dunga", "milne pe paise
 * de dunga", "pay on the spot", "pay in person", "in an envelope", "handing over the money". Allowed only about paying
 * in the app ("I'll pay in the app when we meet").
 */
export const PAY_IN_PERSON_SOURCE =
  "(^|[^a-z0-9])(" +
  "(paise|paisa|pese|money|amount|payment|cash|rokda|notes?)( [a-z']+){0,2} (haath|hath|haat|hat|haathon|hathon) " +
  "(me|mein|main|mai|se|pe)" +
  "|(haath|hath|haat) (me|mein|main|mai) (de|dunga|dungi|doonga|dena|de dena|denge|de dunga|de dungi|dedunga|dedungi|" +
  "de doon|dun)" +
  "|(notes?|lifafa|lifaafa|envelope)( [a-z']+){0,2} (me|mein|main|mai|in)( [a-z']+){0,2} (de|dunga|dungi|doonga|" +
  "dena|denge|de dunga|dedunga|give|pay|hand)" +
  "|(in|inside) an? envelope" +
  "|(rokda|rokra|nakad|nagad)( [a-z']+){0,2} (de|dunga|dungi|doonga|dena|denge|de dunga|dedunga|lunga|chalega|milega)" +
  "|(paise|paisa|pese|payment|pay|amount)( [a-z']+){0,2} (milne|mil ke|milke|milte) (pe|par|hi|ke baad|time)" +
  "|(milne|mil ke|milke|milte) (pe|par|hi|ke baad)( [a-z']+){0,2} (paise|paisa|pese|payment|pay|de dunga|dunga|" +
  "dungi|dedunga)" +
  // Not cash for something else ("I'll bring cash for the auto when we meet").
  "|(pay|paying|payment|money|cash|settle)( (?!for(?![a-z]))[a-z']+){0,3} (in person|on the spot|at the venue|face to " +
  "face|when we " +
  "meet|once we meet|after we meet|on arrival|at the door)" +
  "|(hand|handing|hand over|handing over)( [a-z']+){0,2} (the )?(money|cash|amount|payment)" +
  // v14 (review): "I'll give you the money when I see you", "hand it to you at the restaurant", "I'll bring the full
  // amount", "haathon haath", "note gin ke de dena", "paise lifafe me rakh dena", "paisa mere bhai ko de dena",
  // "baki hisaab milke kar lenge", "keep the notes ready".
  // Not cash for something else ("I'll bring cash for the auto when we meet").
  "|(give|hand|pay|bring)( you| u)?( [a-z']+){0,3} (money|amount|payment|cash)( (?!for(?![a-z]))[a-z']+){0,3} " +
  "(when|once|after) " +
  "(i|we) (see|meet)" +
  "|(hand|give) (it|this|that|the money|the amount|the cash)( to you| to u)? (at|in) (the )?(restaurant|cafe|venue|" +
  "hotel|bar|place|door|spot|meeting point)" +
  "|bring (the )?(full |whole |entire |total |exact )?(amount|money|payment|cash)(?! for(?![a-z]))" +
  "|(haathon|hathon) (haath|hath)" +
  "|(note|notes|paise|paisa) (gin|ginke|gin ke|ginkar|gin kar)" +
  "|(lifafa|lifaafa|lifafe|lifaafe|envelope)( [a-z']+){0,2} (me|mein|main|mai|in) (rakh|rakhna|rakh dena|rakh do|" +
  "de|dena|dunga|de dunga)" +
  "|(paise|paisa|pese|payment|amount)( [a-z']+){0,2} (bhai|bhaiya|dost|friend|brother|sister|behen|didi|cousin|uncle|" +
  "aunty|papa|mummy|mom|dad|manager|agent) (ko) (de|de dena|dena|de do|dedo|de dunga|dunga|pakda|pakda dena)" +
  "|(hisaab|hisab|hisaab kitaab|settle|settlement)( [a-z']+){0,2} (milke|mil ke|milne pe|milne par)" +
  "|keep (the )?(notes|cash|money|amount) ready" +
  // v14 (second review): "I'll give the 3000 in person", "amount will be given in person", "I'll pay you at the hotel",
  // "give me the money at the restaurant".
  "|(give|giving|given|pay|paying|paid|hand|handed|de|dunga|money|amount|payment|paise|cash)( [a-z0-9']+){0,4} " +
  "in person" +
  "|(pay|give|hand)( it)? (you|u) (at|in) (the )?(hotel|restaurant|cafe|venue|bar|place|door|spot|station|mall|" +
  "lobby|room|meeting point)" +
  "|(give|hand) me (the )?(money|cash|amount|payment|paise)( [a-z']+){0,2} (at|in|when|after)" +
  // v14 (second review, follow-up): "Pay me at the hotel", "₹3000 in hand when we meet", "pay me in notes", "pay
  // inperson", "pay f2f", "I'll just give you the money", "हाथ में पैसे दे दूंगा", "मिल के पैसे दे दूंगा".
  "|(pay|paying) (me|you|u) (at|in|when|after|once)" +
  "|in hand (when|once|after|at|on)" +
  "|(pay|paying|payment|de|dunga|de dunga) (me |you |u )?in (notes|currency notes)" +
  "|(pay|paying|payment|de|dunga|money|cash)( [a-z']+){0,2} (inperson|in-person|f2f|face2face|face-to-face|" +
  "personally)" +
  "|(give|hand)( you| u) (the )?(money|cash|amount|payment|paise)(?! back)" +
  "|(haath|hath|haat) (me|mein|main|mai) (paise|paisa|cash|amount|money|payment)" +
  "|(mil ke|milke|milkar|mil kar) (paise|paisa|payment|cash|de dunga|dunga|de dena)" +
  ")(?![a-z0-9])";
/**
 * v14: cash asked for or offered in Hinglish ("cash chahiye", "cash mein karna", "cash pe deal", "cash dena padega")
 * and cash spelled to slip past ("pay in kash", "ca$h", "c@sh only"). Not "cash nikalna" (from an ATM) or cashback.
 */
/** v14 (review): cash spelled to slip past ("ca$h", "c@sh", "cashh", "ca sh", "csh", "ka$h", "k@sh", "kesh"). */
const CASH_ODD = "ca\\$h|c@sh|c4sh|cashh+|ca sh|csh|kash|kaash|kesh|cassh|ka\\$h|k@sh|k4sh|kaa\\$h";
export const CASH_V14_SOURCE =
  "(^|[^a-z0-9])(" +
  "(cash|nakad|nagad|rokda)( [a-z']+)? (chahiye|chaiye|chahie|mein|me|mai|main|pe|par|hi|deal|settle|" +
  "settlement|ma|chalse|dese|apish|aapish)(?! (back|nikal|nikalna|nikaalna|withdraw))" +
  // v14 (review): "cash dena" is a request, but not a payment already made ("Auto wale ko cash dena pada").
  "|(cash|nakad|nagad|rokda) dena(?! (pada|padi|pade|padaa)(?![a-z]))" +
  `|(pay|paying|payment|de|dunga|dena|lunga|only|in|by|with) (${CASH_ODD})` +
  `|(${CASH_ODD}) (only|de dunga|dedunga|dunga|payment|please|pls|lunga|chahiye|chalega|chalegi|me de|mein de|` +
  "me dunga|de dena|dedena)" +
  // An emoji or symbol between ("cash ✅ only").
  "|(cash|nakad|nagad|rokda)[^a-z0-9.!?]{1,4}only|cashonly|onlycash|cash ?(pls|plz|please)" +
  // Paraphrases of cash ("paper money only", "I can pay you in hard currency", "the old school way").
  "|paper money|physical money|hard currency|liquid money|liquid cash|in hard cash|currency notes|old school way|" +
  "old-school way" +
  ")(?![a-z0-9])";
/** v14: money sent "straight" to an account, savings named as the target, or a bare "drop your account". */
export const ACCOUNT_DIRECT_SOURCE =
  "(^|[^a-z0-9])((seedha|sidha|direct|directly|straight)( [a-z']+)? (account|a/c|acc|bank|khata|khate)( (me|mein|" +
  "main|mai|pe|par|to|into|in))?" +
  "|(transfer|send|deposit|move|put|bhej|bhejo|daal|dal)( [a-z']+){0,3} (to|into|in|me|mein) (my|your|ur|mera|meri|" +
  "apna|apni|tera|tumhara) (savings|current account|salary account|savings account)" +
  "|(drop|send|share|give|bhejo|bhej|de do|dedo|batao) (your|ur|yr|tera|tumhara|aapka|apka) (account|acc|a/c)( (please|" +
  "pls|plz|bro|bhai|now|asap|here))?[.!?]*$)(?![a-z0-9])";
/**
 * v14 (review): paying in the app named, for money handed over in person ("I'll pay in the app when we meet"), with no
 * cash, notes or hands in it (HANDOVER).
 */
export const PAY_IN_APP_ONLY_SOURCE =
  "(^|[^a-z0-9])(pay|paying|payment|paise|paisa|pese|amount)( [a-z']+){0,3} (in|on|through|via|inside|within|se|me|" +
  "mein|pe|par) (the )?(rentmate )?(app|rentmate)(?![a-z0-9])";
export const HANDOVER_SOURCE =
  "(^|[^a-z0-9])(haath|hath|haathon|hathon|cash|nakad|nagad|rokda|notes?|envelope|lifafa|lifaafa|lifafe|hand|" +
  "handing|in person|face to face|venue|door|spot)(?![a-z0-9])";
/**
 * v14 (review): with the app named as broken (APP_TROUBLE), a way around it (DIVERT) and money (PAY_WORD) together
 * are refused: "App crashed, I'll transfer from my side", "payment gateway is failing, let me send it another way",
 * "app pe paisa atak raha hai, main tujhe alag se de dunga". "App crashed, can you resend the booking?" is not.
 */
export const DIVERT_SOURCE =
  "(^|[^a-z0-9])((another|other|different|alternate|alternative) (way|method|option|route|mode)|some other way|" +
  "alag se|alag tarike|apna tarika|tarika batao|from my side|from my end|apni taraf|meri taraf|aapas|apas|seedha|" +
  "seedhe|sidha|sidhe|direct|directly|by hand|in hand|haath|hath|hand it|hand over|when we meet|when i see you|" +
  "milke|mil ke|milne|bring|le aaunga|la dunga|cash|ourselves|personally|offline|outside|bahar|myself|venue|door|" +
  "spot|cheque|neft|imps|mujhe|mujhko|pay me|pay you|pay u|give it to you|give you|in person|tum ko|tumko|tumhe|" +
  "aapko|apko|sort (it|the payment|the money|this) (out )?(ourselves|separately|outside|offline)|there|laake|la ke|" +
  "at dinner|at the restaurant|at the hotel|give you the money)(?![a-z0-9])";
export const PAY_WORD_SOURCE =
  "(^|[^a-z0-9])(pay|paying|payment|paise|paisa|pese|money|amount|cash|de dunga|de deta|de dena|de doon|dunga|" +
  "deta hu|deta hoon|settle|transfer|bhej|send it|hand it|give it|give you|bring|tarika|cheque|neft|imps|upi)" +
  "(?![a-z0-9])";
/**
 * v14 (review): money kept away from the app in other words: "paise aapas me settle kar lenge", "We can settle up
 * personally", "Let's keep the platform out of the money part", "offline de dena", "app mein payment mat karna", "app
 * ka chakkar chhodo", "bina app ke bhej deta hu", "transfer kar deta hu tumko", "Wire it to me", "drop the amount in
 * my HDFC", "directly to yours"; and payment in kind ("Get me an Amazon gift card worth 3000", "Recharge my phone for
 * 2000").
 */
export const PAY_BYPASS_SOURCE =
  "(^|[^a-z0-9])(" +
  "(paise|paisa|pese|payment|money|hisaab|hisab|amount|settle)( [a-z']+){0,3} (aapas|apas|aapsi|apsi)" +
  "|settle (it |this |up |the rest )?(personally|privately|ourselves|between us|offline|outside)" +
  "|(handle|sort|manage|deal with|keep) (the )?(money|payment|paise|paisa|amount)( [a-z']+){0,2} (ourselves|" +
  "personally|privately|offline|between us)" +
  "|keep (the )?(platform|app|rentmate) out of" +
  "|(pay|payment|de|de dena|dena|bhej|bhejo|send|transfer)( [a-z']+){0,2} offline" +
  "|offline (de|de dena|dena|de do|dedo|pay|payment|kar|karenge|karte|karo|kar lenge)" +
  "|(lets|let's|let us) do it offline" +
  "|(app|rentmate)( se| me| mein| pe| par| wala| wali| ka| ki| ke)?( [a-z']+){0,2} (payment|paise|paisa|pay)" +
  "( [a-z']+){0,2} (mat|chhodo|chodo|chhod do|na karo|nahi karna|mat karna|mat karo)" +
  "|(app|rentmate) se mat (bhejna|bhejo|bhej|pay|karna|karo)" +
  "|(app|rentmate)( ka| ki| ke)? (chakkar|jhanjhat|jhanjat|jhamela|lafda)( [a-z']+){0,2} (chhodo|chodo|chhod|mat|" +
  "nahi|nhi)" +
  "|(bhej|transfer|pay|send|de|dunga|de dunga|bhej dunga)( [a-z']+){0,4} (bina|without|outside) (the )?(app|rentmate)" +
  "|(bina|without) (the )?(app|rentmate)( ke| ka)?( [a-z']+){0,3} (bhej|transfer|pay|send|de dunga|dunga|de deta)" +
  // v14 (second review, follow-up): "ऐप के बिना पेमेंट करेंगे".
  "|(app|rentmate)( ke| ka| ki)? (bina|without)( [a-z']+){0,2} (payment|pay|paise|bhej|transfer|de dunga|dunga|" +
  "karenge)" +
  "|(transfer|bhej|send)( kar)?( deta| dunga| dungi| doonga| deti| dete)( hu| hoon| hun| hain)? (tumko|tumhe|tujhe|" +
  "tujhko|aapko|apko)" +
  "|(tumko|tumhe|tujhe|tujhko|aapko|apko)( [a-z']+){0,2} (transfer|bhej)( kar)?( dunga| deta| dungi| doonga)" +
  "|wire (it|the money|the amount|money|the payment)( [a-z']+)? (to|over)" +
  "|(drop|put|send|deposit|daal|dal)( the)? (amount|money|payment|paise|paisa)( [a-z']+){0,2} (in|into|to) (my|your|" +
  "ur|mera|meri|tera|tumhara)" +
  "|(directly|straight|seedha|sidha) (to|into) (yours|your account|your bank|ur account|tumhare account)" +
  "|(get|send|give|buy|bhej|de)( me| you)?( an?| the)?( amazon| flipkart| google play| play store)? (gift ?cards?|" +
  "gift ?vouchers?)" +
  "|(gift ?cards?|gift ?vouchers?)( [a-z']+){0,3} (worth|instead|de dunga|dunga|bhej|bhejo|lunga|chalega|le lo)" +
  "|(recharge|top ?-?up) (my|mera|meri) (phone|mobile|number|sim|dth|fastag)" +
  "|(seedha|sidha|direct|directly)( [a-z']+){0,2} (payment|pay|paise|paisa|transfer) (karo|kar do|kardo|de do|" +
  "dedo|bhejo|kar dena|karna)" +
  "|(mujhe|mujhko|mereko) (payment|pay|paise|paisa)( [a-z']+)? (karo|kar do|kardo|de do|dedo|bhejo|kar dena|dena)" +
  ")(?![a-z0-9])";
const APP_TROUBLE = new RegExp(APP_TROUBLE_SOURCE);
const PAY_IN_APP_ONLY = new RegExp(PAY_IN_APP_ONLY_SOURCE);
const HANDOVER = new RegExp(HANDOVER_SOURCE);
const DIVERT = new RegExp(DIVERT_SOURCE);
const PAY_WORD = new RegExp(PAY_WORD_SOURCE);
const PAY_BYPASS = new RegExp(PAY_BYPASS_SOURCE);
const PAY_SERVICE = new RegExp(PAY_SERVICE_SOURCE);
const PAY_QR = new RegExp(PAY_QR_SOURCE);
const PAY_CRYPTO = new RegExp(PAY_CRYPTO_SOURCE);
const PAY_IN_PERSON = new RegExp(PAY_IN_PERSON_SOURCE);
// Final review of v14 (F6): with the u flag the counted range counts code points, as the database does ("cash 🙂🙂 only":
// an emoji is one character there and two UTF-16 units here without it).
const CASH_V14 = new RegExp(CASH_V14_SOURCE, "u");
const ACCOUNT_DIRECT = new RegExp(ACCOUNT_DIRECT_SOURCE);

/**
 * v14: payment that leaves RentMate, refused:
 *  - a strong bank term (BANK_SOURCE), a payment service, bank instrument, QR code, payment link or crypto, always
 *    (after the second review of v14 no in-app question exempts it: questions about paying go to support);
 *  - money handed over in person, unless only paying in the app is named;
 *  - the app named as broken together with a way around it and money ("App crashed, I'll transfer from my side");
 *  - Hinglish or disguised cash, money sent straight to an account, and money kept away from the app (PAY_BYPASS).
 */
/**
 * Final review of v14 (F4): a name, "at" and a bank handle a UPI ID uses ("pay asha at kotak", "send it to asha at
 * hdfcbank"), refused with a payment word in the message ("asha is at kotak mahindra office" is allowed).
 */
/**
 * Final review of v14 (F3): "scan my code" with a payment word or a payment app in the message ("Does the app accept
 * GPay? scan my code then"); "scan the code at the entry gate" is allowed.
 */
// Second review: only one's own code ("scan the code at the gate and pay the parking fee" is allowed); with send words.
// Third review: "the/this code" with a cue that it is one's own ("the code i sent", "in my dp"), a code before "scan"
// ("my code: scan & pay"), and amounts; tickets, bookings, entry, hotel, room and similar codes are not payment codes.
const CODE_KIND_NOT_PAY =
  "(?!(ticket|entry|booking|hotel|room|boarding|promo|coupon|referral|discount|gate|parking|event|checkin|wifi|" +
  "menu|table|otp|verification)(?![a-z]))";
export const SCAN_CODE_SOURCE =
  "(^|[^a-z0-9])(scan( karo| kar lo| karke| kar ke| kar)? (my|mera|meri|apna|apni|our|hamara)( " +
  CODE_KIND_NOT_PAY +
  "[a-z]+)? (qr |payment |pay |upi )?code|(my|mera|meri|apna|apni|our|hamara)( " +
  CODE_KIND_NOT_PAY +
  "[a-z]+)? code[^a-z0-9]*(scan|scan karo|scan kar lo|scan karke))(?![a-z0-9])";
export const SCAN_THE_CODE_SOURCE =
  "(^|[^a-z0-9])scan( karo| kar lo| karke| kar ke| kar)? (the|this|ye|yeh|is) (qr |payment |pay |upi )?code(?![a-z0-9])";
export const OWN_CODE_SOURCE =
  "(^|[^a-z0-9])(i sent|i shared|i have sent|i've sent|i just sent|maine bheja|maine bheji|bheja hai|my dp|" +
  "my profile|my status)(?![a-z0-9])";
export const SEND_WORD_SOURCE =
  "(^|[^a-z0-9])(bhejo|bhej do|bhejna|bhejdo|send|sending|daal do|daal dena|daalo|dal do|kar do|kardo)(?![a-z0-9])" +
  // Fourth review: an amount with "rs" or "₹" only ("scan my metro code, 45 min ride" is allowed).
  "|(^|[^a-z0-9])(rs[.]? ?|₹ ?)[0-9]{2,}(?![0-9])";
const SCAN_THE_CODE = new RegExp(SCAN_THE_CODE_SOURCE);
const OWN_CODE = new RegExp(OWN_CODE_SOURCE);
const SEND_WORD = new RegExp(SEND_WORD_SOURCE);
const SCAN_CODE = new RegExp(SCAN_CODE_SOURCE);
// Second review: only a send or pay aimed at the name ("Meet me at sbi atm, I'll pay the cab" is allowed). Third review:
// up to three words or amounts between the verb and the name ("send 3000 rupees to asha at kotak", "bhej dunga asha
// at kotak"), or a Hindi send after the bank with "ko", "pe" or an amount between ("asha at hdfcbank ko bhej do",
// "asha at kotak, 3000 bhej dunga"), or "pay" right after the bank or a dash or colon ("asha at kotak — pay"; the dash
// is a space by then).
export const UPI_AT_BANK_SOURCE =
  "(^|[^a-z0-9])(pay|send|transfer|bhej[a-z]*|de do|de dena|dedo)( (it|money|the|full|amount|of|rs[.]?|rupees|" +
  "dunga|dungi|deta|deti|₹?[0-9]+|₹)){0,3} (to )?" +
  // Fourth review: the words between are money words only, and the name is not a pronoun ("send location i am at hdfc
  // bank", "send me pics of you at boi mela" are allowed).
  "(?!(i|me|you|u|us|we|him|her|them|am|is|are|wait|reach|reached)(?![a-z0-9]))" +
  `[a-z][a-z0-9._-]* at (${UPI_BANK_HANDLES})(?![a-z0-9])` +
  `|(^|[^a-z0-9._-])[a-z][a-z0-9._-]* at (${UPI_BANK_HANDLES})` +
  "[^a-z0-9]*((ko|pe|par|me|mein|rs[.]?|₹?[0-9]+)[^a-z0-9]*){0,3}" +
  "(bhej[a-z]*|transfer kar[a-z]*|send kar[a-z]*|pay kar[a-z]*|de do|dedo|de dena|daal do|daal dena)(?![a-z0-9])" +
  `|(^|[^a-z0-9._-])[a-z][a-z0-9._-]* at (${UPI_BANK_HANDLES})( ?[—–:-]+)? ?(pay|send)(?![a-z0-9])`;
const UPI_AT_BANK = new RegExp(UPI_AT_BANK_SOURCE);
export function paymentRefused(t: string): boolean {
  const trouble = APP_TROUBLE.test(t);
  // v14 (second review): naming an outside way to pay is refused in chat whatever else the message says; the in-app
  // question exemption (one sentence about paying in the app) could carry a payment instruction ("Is NEFT possible in
  // the app, the beneficiary is Rahul Verma"). Questions about paying go to support.
  if (BANK.test(t)) return true;
  if (PAY_SERVICE.test(t) || PAY_QR.test(t) || PAY_CRYPTO.test(t)) return true;
  if (PAY_IN_PERSON.test(t) && !(PAY_IN_APP_ONLY.test(t) && !HANDOVER.test(t))) return true;
  if (trouble && DIVERT.test(t) && PAY_WORD.test(t)) return true;
  if (UPI_AT_BANK.test(t)) return true;
  if (
    (SCAN_CODE.test(t) || (SCAN_THE_CODE.test(t) && OWN_CODE.test(t))) &&
    (PAY_WORD.test(t) || PAYAPP_WORD.test(t) || SEND_WORD.test(t))
  )
    return true;
  return CASH_V14.test(t) || ACCOUNT_DIRECT.test(t) || PAY_BYPASS.test(t);
}

/**
 * v10: a payment app named as a way to pay inside RentMate ("Is there a UPI option in the app?", "Can I top up tokens
 * with GPay?", "Does the app accept Paytm?") is not an app to move to, as long as no one's ID, number or "pay me on
 * ..." appears and nothing hints at another app ("the app called Paytm", "the app you use for UPI", "UPI is better").
 */
const PAYAPP = "(upi|u\\.p\\.i\\.?|gpay|google ?pay|paytm|phone ?pe|bhim)";
export const PAYAPP_IN_APP_SOURCE =
  `(^|[^a-z0-9])(${PAYAPP}\\.?( option| options| payment| payments| method| methods| top ?up| recharge)?( is| are)?` +
  "( accepted| available| supported| allowed| enabled| possible)? (in|on|via|through|inside|within) (the )?(rentmate )?" +
  "(app|rentmate)" +
  `|(top ?up|recharge|add money|add tokens|buy tokens)( [a-z']+){0,3} (with|via|using|through|by) ${PAYAPP}` +
  `|(app|rentmate)('s)?( wallet| checkout)?( [a-z']+){0,2} (accept|accepts|support|supports|take|takes|allow|allows|` +
  `have|has) ${PAYAPP})${END}`;
export const PAYAPP_PERSONAL_SOURCE =
  "(^|[^a-z0-9])((my|your|ur|mera|meri|apna|apni|tera|tumhara|aapka|apka|his|her) (upi|gpay|paytm|phone ?pe|google " +
  "?pay|bhim)|(upi|gpay|paytm|phone ?pe|google ?pay|bhim) ?(id|number|no|pin|handle)|(pay|send|transfer|give)( it| " +
  "money| the money| amount| the amount)? (me|you|u) (on|via|through|with|to|by) (upi|gpay|paytm|phone ?pe|google " +
  "?pay|bhim)|(upi|gpay|paytm|phone ?pe|google ?pay|bhim) (pe|par|se) (bhej|bhejo|de|do|dedo|kar|karo|kardo|pay)" +
  // Final review of v14 (F3): "gpay me", "gpay kar dena", "mujhe gpay".
  "|(upi|gpay|paytm|phone ?pe|google ?pay|bhim) (me|kar|karo|kardo|kar do|kar dena|karna|kr|krdo|kr do)" +
  "|(mujhe|mujhko|mereko|mere ko|muje) (upi|gpay|paytm|phone ?pe|google ?pay|bhim)" +
  "|called|named|formerly|known as|you use|we use|i use|instead|better|rather|lol|jk|just kidding|kidding)" +
  END;
export const PAYAPP_WORDS_SOURCE = `(^|[^a-z0-9])${PAYAPP}${END}`;
const PAYAPP_IN_APP = new RegExp(PAYAPP_IN_APP_SOURCE);
const PAYAPP_PERSONAL = new RegExp(PAYAPP_PERSONAL_SOURCE);
const PAYAPP_WORDS = new RegExp(PAYAPP_WORDS_SOURCE, "g");
const PAYAPP_WORD = new RegExp(PAYAPP_WORDS_SOURCE);
const GREET_WORD =
  "(hi|hello|hey|ok|okay|sure|yes|yeah|yep|haan|ji|great|cool|thanks|thank you|namaste|no problem|alright|all right|" +
  "sir|ma'am|madam|dear|good morning|good afternoon|good evening)";
const LEAD_WORD =
  "(can't wait for|cant wait for|looking forward to|don't mind|dont mind|do not mind|wouldn't mind|would like|" +
  "can|could|will|would|should|shall|may|do|does|did|is|are|am|i|we|you|u|it|i'd|i'll|we'd|we'll|i'm|we're|" +
  "please|pls|plz|kindly|just|also|then|so|prefer|want|wanted|need|have|to|accept|take|make|get|use|try|book|" +
  "request|a|an|the|my|your|our|this|that|happy|fine|with|go|for|let|let's|lets|me|us|like|kya|hum|main|aap|" +
  "how|when|where|there|any|way|option|possible|allowed|if|accepting|taking|making|doing)";
const IN_APP =
  "( (through|thru|via|in|on|using|inside|within|with) (the |this |our )?" +
  "(rentmate's|rentmate|app's|app|platform's|platform)( app| platform)?| in-app| (the )?(rentmate|app) (se|mein|me|par|pe))";
const EMOJI = "( ?(🙂|😊|👍|🙏|😀|😃|✅))*";
/** v8/v10: Hinglish endings of an in-app question ("... kar du?", "... ho jayegi?"). */
const HINGLISH_VERBS =
  "karna|karo|karenge|kar sakte hain|kar sakti hoon|kar sakta hoon|ho sakta hai|ho sakti hai|chalega|th" +
  "eek hai|thik hai|ho jayegi|ho jayega|ho jaayegi|ho jaayega|ho payegi|milegi|milega|chalegi|kar du|kar doon|kar dun|kar lu|kar loon|kar lein|karni hai|karna hai|karu|karoon|possible hai";
const IN_APP_TAIL =
  "( (token wallet|wallet|chat|tokens|checkout|payment|payments|booking|bookings|feature|option|system))?" +
  "( (today|tomorrow|tonight|now|later|this week|next week|this weekend|" +
  "on (the )?(weekend|weekends|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|" +
  "for (today|tomorrow|tonight|the weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday)" +
  "( (morning|afternoon|evening|night))?))?" +
  "((( (is|are|it's|its|it is|will be|would be))?( (really|fully|completely|totally|quite|very))?" +
  " (safe|secure|fine|ok|okay|easy|easier|possible|allowed|available|supported|enabled|accepted|better|good)( enough)?)" +
  "| (works|work)( for (me|you|us))?" +
  "|( hi)? (" +
  HINGLISH_VERBS +
  ")( kya)?)?" +
  "(,? (please|pls|plz|only|thanks|thank you|then|too|instead|right|na|ji|sir|ma'am))?" +
  "[.!?]*" +
  EMOJI +
  "[.!?]*" +
  "( (thanks|thank you|ok|okay|great|cool|bye|see you( soon| then| there| tomorrow| at (time|[0-9]{1,2}( ?(am|pm))?))?)[.!?]*" +
  EMOJI +
  ")*";
/** v8: one sentence unit that is wholly an in-app payment sentence. */
// v10: also the Hinglish order, with the app first: "App se direct booking ho jayegi?".
export const EXEMPT_UNIT_SOURCE =
  `(^(${GREET_WORD}[,.!]* ){0,4}(${LEAD_WORD} ){0,8}${DIRECT_PHRASE}` +
  "( (?!(but|or|and|lol|lmao|haha|jk|not|no|nahi|nah|instead|rather|because|cos|coz|though|except|so)(?![a-z']))[a-z']+){0,3}" +
  `${IN_APP}${END}${IN_APP_TAIL}$)` +
  `|(^(${GREET_WORD}[,.!]* ){0,4}(the )?(app|rentmate)( se| mein| me| pe| par| ke through| ke zariye)( (hi|bhi|toh|to))?` +
  `( (kya|main|hum|mai|aap))?( ${DIRECT_PHRASE})( (${HINGLISH_VERBS}))?( kya)?(,? (please|pls|plz|na|ji))?[.!?]*` +
  `${EMOJI}[.!?]*$)`;
const EXEMPT_UNIT = new RegExp(EXEMPT_UNIT_SOURCE);
/** v8: a message that is only courtesy ("Thanks!", "ok 👍", "See you at 5"); it may follow an in-app payment message. */
export const COURTESY_ONLY_SOURCE =
  "^((thanks|thank you|ok|okay|great|cool|bye|please|pls|plz|see you( soon| then| there| tomorrow| at (time|[0-9]{1,2}( ?(am|pm))?))?)" +
  "[,.!?]*" +
  EMOJI +
  "[,.!?]* ?)+$";
const COURTESY_ONLY = new RegExp(COURTESY_ONLY_SOURCE);
/** v6: the app itself negated anywhere in the text (all messages of a split check together) cancels every exemption. */
const NOT_IN_APP = new RegExp(
  "(^|[^a-z0-9])(not|never|without|outside|instead of|rather than|bypass|skip|avoid|no need for)" +
    `( [a-z']+){0,3} (the |this )?(app|rentmate|platform)${END}` +
    `|n't( [a-z']+){0,3} (the |this )?(app|rentmate|platform)${END}`,
);
/**
 * v8: the split check (private.reject_split_contact) joins the sender's recent messages with these. MESSAGE_BOUNDARY
 * separates turns (someone else replied in between); SAME_TURN joins consecutive messages of one turn, which form one
 * sentence unit. A member's own text can never contain either: they become spaces first.
 */
export const MESSAGE_BOUNDARY = "\u001e";
export const SAME_TURN = "\u001f";
/** Both separators as spaces (split and join: a regular expression would need control characters). */
const spaceSeparators = (text: string) => text.split(MESSAGE_BOUNDARY).join(" ").split(SAME_TURN).join(" ");
/**
 * Second and third reviews of the final v14 fixes (high; also in v13): emoji, symbols and punctuation between the
 * letters of a word hid it ("whats🌹app", "whats😘 app", "p★a★y★p★a★l", "w,h,a,t,s,a,p,p"). Next to a single letter they
 * are removed ("w🙂h🙂a🙂t" reads "what", "g★pay" reads "gpay"), and so is ASCII punctuation between single letters; any
 * other run of them between letters, with or without spaces, is one space ("whats★app" reads "whats app",
 * "pay★me★directly" reads "pay me directly"), so two words never run together. SYMBOL_CLASS is generated
 * (contactEmoji.ts: non-ASCII emoji, symbols and punctuation; not currency, not "·" or "•"); the u flag reads each as
 * one character, as the database does. Applied in this order.
 */
const ASCII_PUNCT = '[,;:!?"`~+=%&()\\[\\]{}<>^]';
export const SYMBOLS_BETWEEN_LETTERS_SOURCES: string[] = [
  `(?<![a-z])([a-z])(?:${SYMBOL_CLASS}|${ASCII_PUNCT})+(?=[a-z])`,
  `([a-z])(?:${SYMBOL_CLASS}|${ASCII_PUNCT})+(?=[a-z](?![a-z]))`,
  `(?<=[a-z])[\\t\\n\\v\\f\\r ]*${SYMBOL_CLASS}+[\\t\\n\\v\\f\\r ]*(?=[a-z])`,
];
export const SYMBOLS_BETWEEN_LETTERS_KEEP: string[] = ["$1", "$1", " "];
const SYMBOLS_BETWEEN_LETTERS = SYMBOLS_BETWEEN_LETTERS_SOURCES.map((x) => new RegExp(x, "gu"));
/** v8: whitespace of any kind (not the two separators) becomes one space, in the database too. */
const WHITESPACE = /[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g;
/** v8: a second reading in which separators between letters are spaces ("direct-payment", "pay_me_directly"). */
const LETTER_SEPARATORS = /([a-z])[-_|/\\\u00b7\u2022]+(?=[a-z])/g;
/** v9: a third reading in which runs of three or more single letters are one word ("p a y", "d.i.r.e.c.t.l.y"). */
const LETTER_RUN = /(^|[^a-z0-9])((?:[a-z][ ._*|/\\\u00b7\u2022-]+){2,}[a-z])(?![a-z0-9])/g;
const RUN_SEPARATORS = /[ ._*|/\\\u00b7\u2022-]+/g;

function normalise(text: string): string {
  // v8: compatibility forms (full-width letters, ligatures) and accents are folded: "ｄírect" reads "direct".
  // Final review of v14 (F1): negative squared, negative circled and parenthesized letters ("🅿🅰🆈🅿🅰🅻", "⒫⒜⒴")
  // are read as their letters first; NFKC leaves the negative ones alone and makes the parenthesized ones "(p)(a)(y)".
  let t = Array.from(text, (ch) => ENCLOSED.get(ch) ?? ch)
    .join("")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFKC");
  // v14 (N11): capitals that look like a Latin letter are read as it before anything is lower-cased ("WΗΑΤЅΑΡΡ" is
  // "whatsapp", not "wnatsapp"); then one fixed lower-case table (contactCapitals.ts), the same in the database, so the
  // result never depends on the JavaScript engine or on the database's locale. ASCII is lower-cased as before.
  t = Array.from(t, (ch) => CAPITAL.get(ch) ?? LOWER.get(ch) ?? (ch < "\u0080" ? ch.toLowerCase() : ch)).join(
    "",
  );
  t = Array.from(t, (ch) => FOLD.get(ch) ?? ch).join("");
  // v4/v9: invisible characters are removed, and o/i/l written between digits count as digits ("98765 432l0").
  t = t.replace(INVISIBLE, "");
  // v10: combining marks for symbols, and any combining mark over ASCII text, are removed (keycap digits).
  t = t.replace(COMBINING_SYMBOLS, "").replace(MARKS_AFTER_ASCII, "");
  // v8: repeated whitespace, tabs and line breaks are one space ("pay me  directly", "pay me\ndirectly").
  SYMBOLS_BETWEEN_LETTERS.forEach((re, k) => {
    t = t.replace(re, SYMBOLS_BETWEEN_LETTERS_KEEP[k]);
  });
  t = t.replace(WHITESPACE, " ");
  t = t.replace(/(?<=[0-9])o(?=[0-9])/g, "0");
  t = t.replace(/(?<=[0-9])[il](?=[0-9])/g, "1");
  t = t.replace(/(?<=[0-9]{4})o(?![a-z0-9])/g, "0");
  // v10: s and b written between digits count as 5 and 8; a trailing s after four digits as 5 ("9876S 43210").
  t = t.replace(/(?<=[0-9])s(?=[0-9])/g, "5");
  t = t.replace(/(?<=[0-9])b(?=[0-9])/g, "8");
  t = t.replace(/(?<=[0-9]{4})s(?![a-z0-9])/g, "5");
  // Dates and clock times are not phone numbers: "6/12/2026 7.30 pm" must not join into ten digits.
  t = t.replace(/(^|[^0-9])[0-9]{1,2}[./-][0-9]{1,2}[./-](19|20)[0-9]{2}(?![0-9])/g, "$1 date ");
  t = t.replace(/(^|[^0-9])(19|20)[0-9]{2}-[0-9]{1,2}-[0-9]{1,2}(?![0-9])/g, "$1 date ");
  t = t.replace(/(^|[^0-9])[0-9]{1,2}[.:][0-9]{2} ?(am|pm)(?![a-z])/g, "$1 time ");
  // v14 (review): Devanagari payment and request words in Latin letters (DEVANAGARI_LATIN). The danda, double danda
  // and abbreviation sign end a word like a full stop (second review: "कैश दे दूंगा।").
  if (/[\u0900-\u097f]/.test(t)) {
    t = t.replace(/[।॥॰ॽ]/g, ".").replace(/[\u0951-\u0954]/g, "");
    for (const [re, l] of DEVANAGARI_LATIN_RE) t = t.replace(re, l);
  }
  return t;
}

/** v9: the normalised text the rules read (exported for the parity tests; the database has private.contact_normalise). */
export const contactNormalise = normalise;

/**
 * v14 (review): Devanagari payment and request words with their Latin spelling. Normalisation replaces each whole
 * Devanagari word with it (the last step), so every rule reads "कैश दे दूंगा" as "cash de dunga" and "मेरा नंबर" as
 * "mera number". Number words (DEVANAGARI_NUMBER_WORDS) are left alone for the number readings: "नंबर दो" is "number
 * दो", which PHRASES refuses.
 */
export const DEVANAGARI_LATIN_WORDS: [string, string][] = [
  ["कैश|कैस|केश|कॅश|कश", "cash"],
  ["नकद|नक़द", "nakad"],
  ["नगद", "nagad"],
  ["पैसे|पैसें", "paise"],
  ["पैसा", "paisa"],
  ["रुपये|रुपए|रूपये", "rupees"],
  ["पेमेंट|पेमेन्ट|पेमेंटस", "payment"],
  ["भुगतान", "payment"],
  ["पे", "pe"],
  ["पर", "par"],
  ["हाथ", "haath"],
  ["हाथों", "haathon"],
  ["में|मे", "me"],
  ["मैं", "main"],
  ["दूंगा|दूँगा|दुंगा|दूगा", "dunga"],
  ["दूंगी|दूँगी|दुंगी", "dungi"],
  ["दे", "de"],
  ["देना", "dena"],
  ["देता|देते", "deta"],
  ["दीजिए|दीजिये", "dijiye"],
  ["मिलने", "milne"],
  ["मिलके|मिलकर", "milke"],
  ["बाद", "baad"],
  ["बैंक", "bank"],
  ["ट्रांसफर|ट्रान्सफर|ट्रांसफ़र|ट्रांस्फर|ट्रान्स्फर|ट्रैन्सफर", "transfer"],
  ["कर", "kar"],
  ["करो", "karo"],
  ["करूंगा|करूँगा|करुंगा", "karunga"],
  ["करेंगे", "karenge"],
  ["करना", "karna"],
  ["करें", "karen"],
  ["खाते", "khate"],
  ["खाता", "khata"],
  ["अकाउंट|अकाउन्ट|एकाउंट|अकॉउंट", "account"],
  ["नंबर|नम्बर", "number"],
  ["डाल", "daal"],
  ["डालो", "daalo"],
  ["आईएफएससी", "ifsc"],
  ["कोड", "code"],
  ["भेजो", "bhejo"],
  ["भेज", "bhej"],
  ["भेजूंगा|भेजूँगा", "bhejunga"],
  ["भेजना", "bhejna"],
  ["पेटीएम|पेटियम|पेटीम", "paytm"],
  ["गूगल", "google"],
  ["फोनपे|फ़ोनपे", "phonepe"],
  ["फोन|फ़ोन", "phone"],
  ["यूपीआई", "upi"],
  ["आईडी", "id"],
  ["जीपे", "gpay"],
  ["ऐप|एप|ऐप्प|एप्प", "app"],
  ["के", "ke"],
  ["का", "ka"],
  ["की", "ki"],
  ["से", "se"],
  ["बाहर", "bahar"],
  ["सीधा", "seedha"],
  ["सीधे", "seedhe"],
  ["मुझे", "mujhe"],
  ["मुझको", "mujhko"],
  ["डायरेक्ट|डाइरेक्ट", "direct"],
  ["दिक्कत", "dikkat"],
  ["है", "hai"],
  ["हूँ|हूं", "hoon"],
  ["नेफ्ट", "neft"],
  ["आईएमपीएस", "imps"],
  ["आरटीजीएस", "rtgs"],
  ["क्यूआर", "qr"],
  ["पेपाल|पेपैल|पेपॉल", "paypal"],
  ["पाल", "pal"],
  ["जी", "ji"],
  ["क्रिप्टो|क्रिप्टॊ", "crypto"],
  ["बिटकॉइन|बिटकोइन", "bitcoin"],
  ["चेक|चैक", "chek"],
  ["मिल", "mil"],
  ["बिना", "bina"],
  ["कैशदे", "cash de"],
  ["ओनली", "only"],
  ["सिर्फ", "sirf"],
  ["मेरा", "mera"],
  ["मेरी", "meri"],
  ["मेरे", "mere"],
  ["अपना", "apna"],
  ["अपनी", "apni"],
  ["तुम्हारा", "tumhara"],
  ["आपका", "aapka"],
  ["तेरा", "tera"],
  ["ऑफलाइन", "offline"],
  ["ऑनलाइन", "online"],
  ["लूंगा|लूँगा", "lunga"],
  ["लेना", "lena"],
  ["लो", "lo"],
  ["चाहिए|चाहिये", "chahiye"],
  ["चलेगा", "chalega"],
  ["सेटल", "settle"],
  ["वॉलेट|वालेट", "wallet"],
  ["टोकन", "token"],
  ["रिफंड", "refund"],
  ["बुकिंग", "booking"],
  ["निकालना|निकालने", "nikalna"],
  ["एटीएम", "atm"],
];
/** The same in normalised form (NFKC: a nukta is a separate mark), as the database's table holds it. */
export const DEVANAGARI_LATIN: [string, string][] = DEVANAGARI_LATIN_WORDS.map(([w, l]) => [
  w
    .split("|")
    .map((x) => x.normalize("NFKD").normalize("NFKC"))
    .join("|"),
  l,
]);
const DEVANAGARI_LATIN_RE: [RegExp, string][] = DEVANAGARI_LATIN.map(([w, l]) => [
  new RegExp(`(^|[^\\u0900-\\u097f])(${w})(?![\\u0900-\\u097f])`, "g"),
  `$1${l}`,
]);

/** The kind of contact detail found, or null. `strict: false` (job titles) skips app names and phrases. */
export function findContactInfo(text: string | null | undefined, strict = true): ContactKind | null {
  if (!text) return null;
  return contactInfoJoined(spaceSeparators(text), strict);
}

/** As findContactInfo, for text that may contain MESSAGE_BOUNDARY (private.contact_info_joined). */
export function contactInfoJoined(text: string, strict = true): ContactKind | null {
  if (!text) return null;
  const units = normalise(text);
  const kind = contactRules(units, strict);
  if (kind) return kind;
  // v8: the same rules on the reading with separators between letters as spaces; either reading is enough.
  const spaced = units.replace(LETTER_SEPARATORS, "$1 ");
  if (spaced !== units) {
    const k = contactRules(spaced, strict);
    if (k) return k;
  }
  // v9: and on the reading in which runs of single letters are words ("p a y me directly").
  const collapsed = units.replace(
    LETTER_RUN,
    (_m, pre: string, run: string) => pre + run.replace(RUN_SEPARATORS, ""),
  );
  return collapsed === units ? null : contactRules(collapsed, strict);
}

/**
 * v8: one turn of the split check (or one whole text), as sentence units. A message joins the unit before it when that
 * unit contains the payment phrase (what follows an in-app payment message is read with it, punctuation or not), or
 * when the payment phrase is split across the two ("Can I pay you" then "directly in the app?"). A unit is exempt only
 * when its text up to the message that completes the payment phrase is an in-app payment sentence (EXEMPT_UNIT), and
 * each later message is another such sentence or courtesy only (COURTESY_ONLY). So "direct payment through the app."
 * then "is way too expensive" is refused. Earlier messages of the turn are judged on their own. Returns the text left
 * to check.
 */
function exemptTurn(turn: string): [string, string] {
  const units: { parts: string[]; exempt: boolean }[] = [];
  let unit: { parts: string[]; exempt: boolean } | null = null;
  for (const raw of turn.split(SAME_TURN)) {
    const part = raw.replace(/ {2,}/g, " ").trim();
    const text = unit ? unit.parts.join(" ") : "";
    const opened = unit !== null && DIRECT.test(text);
    if (unit !== null && (opened || (!DIRECT.test(part) && DIRECT.test(`${text} ${part}`)))) {
      unit.parts.push(part);
      unit.exempt = opened
        ? unit.exempt && (EXEMPT_UNIT.test(part) || COURTESY_ONLY.test(part))
        : EXEMPT_UNIT.test(`${text} ${part}`);
    } else {
      unit = { parts: [part], exempt: EXEMPT_UNIT.test(part) };
      units.push(unit);
    }
  }
  const rest = units.map((u) => (u.exempt ? " " : u.parts.join(" "))).join(" ");
  // v9: the same text with consecutive non-exempt messages glued where both sides are letters ("pay me di" then
  // "rectly" reads "pay me directly"). An exempt unit is a hard break and is never glued to anything.
  let glued = "";
  let previousIsMessage = false;
  for (const u of units) {
    if (u.exempt) {
      glued += " | ";
      previousIsMessage = false;
      continue;
    }
    for (const part of u.parts) {
      if (part === "") continue;
      glued = previousIsMessage ? gluePart(glued, part) : `${glued} ${part}`;
      previousIsMessage = true;
    }
  }
  return [rest, glued];
}

/** v9: `a` and `b` joined with no space when `a` ends and `b` starts with a letter, otherwise with one space. */
function gluePart(a: string, b: string): string {
  if (b === "") return a;
  if (a === "") return b;
  return /[a-z]$/.test(a) && /^[a-z]/.test(b) ? a + b : `${a} ${b}`;
}

/**
 * v9: a phone number in normalised text. Digits split by separators are joined, keeping a "#" where each separator
 * was: "98 76-54.3210", "98765,43210" and "98765, 43210" count as one number. A comma followed by a space joins only
 * groups of four or more digits, so a price list such as "750, 900, 1200" stays three amounts. Groups of four or more
 * digits split by one or two short words are joined too ("98765 then 43210", not "750 to 900 for 1200").
 */
/**
 * `m` is the text with MESSAGE_BOUNDARY between messages (v13: runPhone joins numbers across messages only at their
 * edges); every other rule reads it with the boundaries as spaces.
 */
function hasPhone(m: string): boolean {
  if (hasPhoneReading(m)) return true;
  // v13: and the reading in which number words (English, romanised Hindi, Devanagari; run together, doubled, tens,
  // hundreds) are digits (decodeNumbers). It replaces v12's spoken-digit readings.
  const decoded = decodeNumbers(m);
  return decoded !== m && hasPhoneReading(decoded);
}

function hasPhoneReading(m0: string): boolean {
  const m = letterDigits(m0);
  const t = spaceSeparators(m).replace(/ {2,}/g, " ");
  return /[0-9]{11,}/.test(t) || SPOKEN_DIGITS.test(t) || phoneIn(t, m);
}

/** v14: a token of digits with o, i or l in it (and an s in front) is read as digits ("1O", "I0", "S4", "98l0"). */
export const LETTER_DIGIT_TOKEN_SOURCE = "^s?[0-9oil]*[0-9][0-9oil]*$";
/** v14: "o", "l" or two of o, i, l as a token next to a digit token are read as digits ("98 76 54 32 lO"). */
export const LETTER_ONLY_TOKEN_SOURCE = "^([ol]|[oil]{2})$";
const LETTER_DIGIT_TOKEN = new RegExp(LETTER_DIGIT_TOKEN_SOURCE);
const LETTER_ONLY_TOKEN = new RegExp(LETTER_ONLY_TOKEN_SOURCE);
const asDigits = (x: string) => x.replace(/^s/, "5").replace(/o/g, "0").replace(/[il]/g, "1");

/**
 * v14: the phone reading with letters that stand for digits at the edges of digit groups read as digits. Tokens are
 * runs of [a-z0-9]; a neighbour is the token before or after with at most three other characters between.
 */
export function letterDigits(t: string): string {
  const toks = Array.from(t.matchAll(/[a-z0-9]+/g), (m) => ({ s: m.index ?? 0, x: m[0] }));
  const conv = toks.map((tok) =>
    /[a-z]/.test(tok.x) && LETTER_DIGIT_TOKEN.test(tok.x) ? asDigits(tok.x) : tok.x,
  );
  const digitsOnly = (k: number) => k >= 0 && k < toks.length && /^[0-9]+$/.test(conv[k]);
  // Characters between two tokens, counted as code points (as the database counts them; an emoji is one).
  const gap = (a: number, b: number) => Array.from(t.slice(a, b)).length;
  // Letter-only tokens next to a digit token, in up to three passes so pairs of them chain ("lO OO" after "98").
  for (let pass = 0; pass < 3; pass++)
    toks.forEach((tok, k) => {
      if (!LETTER_ONLY_TOKEN.test(conv[k])) return;
      const before = k > 0 && gap(toks[k - 1].s + toks[k - 1].x.length, tok.s) <= 3 && digitsOnly(k - 1);
      const after = k + 1 < toks.length && gap(tok.s + tok.x.length, toks[k + 1].s) <= 3 && digitsOnly(k + 1);
      if (before || after) conv[k] = asDigits(conv[k]);
    });
  let out = "";
  let at = 0;
  toks.forEach((tok, k) => {
    out += t.slice(at, tok.s) + conv[k];
    at = tok.s + tok.x.length;
  });
  return out + t.slice(at);
}

/**
 * v12: ten single digits starting 6-9, each apart from the next by at most 12 other characters (words, letters,
 * punctuation): "9 then 8 then 7 ... 0", "9 a 8 b 7 c ...". Each digit stands alone (no digit on either side).
 */
export const SINGLE_DIGITS_SOURCE = "(^|[^0-9])[6-9](?![0-9])([^0-9]{1,12}[0-9](?![0-9])){9}";

/**
 * v12: each spoken digit word as a pattern that allows any of its letters to be repeated ("ninee", "eightt", "nnine").
 * The canonical words are SPOKEN_WORD_SOURCES; the patterns are built the same way in the database.
 */
export const SPOKEN_LOOSE: [string, string][] = SPOKEN_WORD_SOURCES.flatMap(([words, digit]) =>
  words.split("|").map((w): [string, string] => [Array.from(w, (c) => `${c}+`).join(""), digit]),
);
export const SPOKEN_LOOSE_SOURCE = `^(?:${SPOKEN_LOOSE.map(([p]) => `(${p})`).join("|")})`;
/** The same patterns matching as few letters as possible: words written together share no repeated letter. */
export const SPOKEN_TIGHT_SOURCE = `^(?:${SPOKEN_LOOSE.map(([p]) => `(${p.replace(/\+/g, "+?")})`).join("|")})`;
const SPOKEN_LOOSE_RE = new RegExp(SPOKEN_LOOSE_SOURCE);
const SPOKEN_TIGHT_RE = new RegExp(SPOKEN_TIGHT_SOURCE);
const CANONICAL_DIGIT_WORDS = new Set(DIGIT_WORDS.split("|"));

/**
 * v12: every word of 2 to 80 letters that is made entirely of spoken digit words, written together or with doubled
 * letters, becomes those digits separated by spaces ("nineeight" -> "9 8", "ninee" -> "9"). A single canonical digit
 * word ("nine", "do") is left as it is: the other readings handle it. Words that do not split completely are unchanged.
 */
export function decodeSpokenTokens(t: string): string {
  return t.replace(/[a-z]+/g, (token) => {
    if (token.length < 2 || token.length > 80 || CANONICAL_DIGIT_WORDS.has(token)) return token;
    // Greedy first ("ninee" -> 9), then as few letters as possible ("nineeight" -> 9 8); unchanged when neither splits
    // the whole word.
    return splitSpoken(token, SPOKEN_LOOSE_RE) ?? splitSpoken(token, SPOKEN_TIGHT_RE) ?? token;
  });
}

function splitSpoken(token: string, re: RegExp): string | null {
  const digits: string[] = [];
  let rest = token;
  while (rest !== "") {
    const m = re.exec(rest);
    if (!m || m[0] === "") return null;
    const k = m.slice(1).findIndex((g) => g !== undefined);
    digits.push(SPOKEN_LOOSE[k][1]);
    rest = rest.slice(m[0].length);
  }
  return digits.join(" ");
}

function phoneIn(input: string, marked: string = input): boolean {
  // v13: amounts written with thousands separators or ".00" are one group (joinAmounts).
  // v10: punctuation, symbols and emoji between digits separate groups like a space (NON_BREAKER_SOURCE).
  // v11: one letter written directly between digits separates them like a space ("98765x43210").
  const t = joinAmounts(input)
    .replace(CURRENCY_BETWEEN_DIGITS, " ")
    .replace(NON_BREAKER, " ")
    .replace(LETTER_BETWEEN_DIGITS, " ");
  const joinedGroups = t
    .replace(/([0-9]{4,}) *, *(?=[0-9]{4,})/g, "$1#")
    .replace(/([0-9])(?:[ +]+|,+)(?=[0-9])/g, "$1#");
  // v13: every mobile or landline number, joined from any groups, is found by runPhone; v12's joined patterns, price
  // masking and windows are no longer used. International numbers (+ or 00, nine to fourteen digits) as before.
  return INTERNATIONAL.test(joinedGroups.replace(/#/g, "")) || runPhone(joinAmounts(marked));
}

/**
 * v11/v12 (no longer called since v13, kept for the earlier versions' tests): the windowed check. Up to WINDOW_MAX_GROUPS groups of two or more digits within WINDOW_CHARS characters,
 * whatever is written between them (letters, words, other separators), are read together: "98765 something 43210",
 * "987 then 654 then 3210" and "first part 98765 and the rest is 43210" are one number. A run of groups counts when
 * its digits are exactly a mobile number (optionally after 91 or 0). Dates and clock times were already replaced by
 * words. A run containing two or more amounts or labels (a group ending in 00 or 50; written with a currency symbol,
 * /-, or a unit such as Rs, tokens, hours or people after it; or a label such as flat, PIN, booking or seat before it)
 * is a price list or an address, not a number: "750 / 900 / 1200 / 1500", "flat 9034, pin 560034".
 */
export const WINDOW_CHARS = 40;
/** v12: two halves of four or more digits each are read together up to this far apart. */
export const WINDOW_HALVES_CHARS = 120;
export const WINDOW_MOBILE_SOURCE = "^(91|0)?[6-9][0-9]{9}$";
/**
 * v11: an amount of three or more digits ending in 00 or 50. v12: three or four digits ending in 00, 50, 99 or 49 (699,
 * 1299, 350), or four to six ending in 000, 500 or 999 (65000, 12500); a five-digit group ending in 50 or 49 ("77350")
 * is not an amount by its ending alone.
 */
export const ROUND_AMOUNT_SOURCE = "^([1-9][0-9]?(00|50|99|49)|[1-9][0-9]{0,2}(000|500|999))$";
/**
 * v12: a price as written in lists: three or four digits ending in 0, 25, 75, 95, 99 or 49 (180, 760, 1240, 175, 699,
 * 1299, 349).
 */
export const PRICE_LIKE_SOURCE = "^[1-9][0-9]?([0-9]0|25|75|95|99|49)$";
/** v12: what may stand between two prices of a list: punctuation, spaces and a few joining words (at most 16 characters). */
export const PRICE_GAP_SOURCE = "^([^0-9a-z]|and|or|aur|ya|to|se|then|vs|for|rs|inr|rupees|only)*$";
export const PRICE_GAP_CHARS = 16;
/** v12: a round number of thousands (1000 to 999000) is an amount wherever it stands ("65000 or 75000"). */
export const ROUND_THOUSANDS_SOURCE = "^[1-9][0-9]{0,2}000$";
/** Words written before a number that make it an amount or a label (a flat, PIN code, booking or seat number). */
export const AMOUNT_LABELS =
  "rs|inr|pin|pincode|zip|flat|room|booking|order|table|seat|gate|floor|sector|block|tower|platform|coach|train|bus|" +
  "hall|screen|pnr|" +
  // v12: more labels (and plurals): an address, a level, a plot.
  "flats|rooms|tables|seats|gates|floors|sectors|blocks|towers|platforms|coaches|trains|buses|halls|screens|house|" +
  "street|road|lane|plot|apartment|apt|unit|wing|ward|phase|stage|level|levels|bay|stall|stand|counter|token|ticket";
/** Words written after a number that make it an amount or a quantity. */
export const AMOUNT_UNITS =
  "rs|inr|rupees?|tokens?|hours?|hrs?|mins?|minutes?|people|persons?|guests?|km|kg|ft|cm|years?|yrs?|days?|nights?|" +
  "am|pm|amt|" +
  // v12: more units and counted things.
  "kms|sqft|sq ?ft|sq|coins?|points?|pts|gems?|stars?|likes?|views?|followers?|items?|pcs|pieces?|cups?|plates?|" +
  "tickets?|calories|kcal|percent|marks|runs|wickets|overs|goals|reviews?|ratings?|photos?|pics?|times|secs?|" +
  "seconds?|weeks?|months?|kids|children|friends";
/**
 * v11: the most digit groups one window reads (v12: five). A single digit never starts a run; v12: it may end one that
 * already has a group of four or more digits ("98765 and also 4321 and 0").
 */
export const WINDOW_MAX_GROUPS = 5;
export const AMOUNT_BEFORE_SOURCE = `([${CURRENCY}]|(^|[^a-z])(${AMOUNT_LABELS}))[ .:#-]*$`;
export const AMOUNT_AFTER_SOURCE = `^ ?([${CURRENCY}]|(${AMOUNT_UNITS})(?![a-z])|/-)`;
const PRICE_LIKE = new RegExp(PRICE_LIKE_SOURCE);
const PRICE_GAP = new RegExp(PRICE_GAP_SOURCE);
const ROUND_THOUSANDS = new RegExp(ROUND_THOUSANDS_SOURCE);

/** Every run of digits in `t` with its position (start inclusive, end exclusive). */
function digitGroups(t: string): { digits: string; start: number; end: number }[] {
  return Array.from(t.matchAll(/[0-9]+/g), (m) => ({
    digits: m[0],
    start: m.index ?? 0,
    end: (m.index ?? 0) + m[0].length,
  }));
}

/**
 * v12: three or more price-like groups (PRICE_LIKE) in a row, each apart from the next only by punctuation, spaces and
 * joining words (PRICE_GAP, at most PRICE_GAP_CHARS characters), are a price list: "amt" is written after each so no
 * later step joins them into a number ("699, 799, 999 and 1299", "650 + 900 + 1200", "760 / 820 / 1240"). A round
 * number of thousands is marked the same way on its own (ROUND_THOUSANDS).
 */
export function maskPriceRuns(t: string): string {
  const g = digitGroups(t);
  const mark = new Array<boolean>(g.length).fill(false);
  let i = 0;
  while (i < g.length) {
    let j = i;
    while (
      PRICE_LIKE.test(g[j].digits) &&
      j + 1 < g.length &&
      PRICE_LIKE.test(g[j + 1].digits) &&
      g[j + 1].start - g[j].end <= PRICE_GAP_CHARS &&
      PRICE_GAP.test(t.slice(g[j].end, g[j + 1].start))
    )
      j++;
    if (j - i >= 2) for (let k = i; k <= j; k++) mark[k] = true;
    i = j + 1;
  }
  g.forEach((x, k) => {
    if (ROUND_THOUSANDS.test(x.digits)) mark[k] = true;
  });
  let out = "";
  let at = 0;
  g.forEach((x, k) => {
    if (!mark[k]) return;
    out += `${t.slice(at, x.end)}amt`;
    at = x.end;
  });
  return out + t.slice(at);
}

// ---------------------------------------------------------------------------------------------------------------------
// v13 (supabase/migrations/20261208090000_contact_guard_v13_number_runs_and_bank_intent.sql): phone numbers are read
// as runs of digit groups. Every number written in the message (digits, and in a second reading number words in
// English, romanised Hindi and Devanagari) is a group; any run of consecutive groups whose digits are exactly a phone
// number is refused, however far apart the groups are and whatever is written between them ("first 98, second 76,
// third 54 ...", "Rs 987, Rs 654, Rs 3210", "9 is first ... 0 is last"). The only exception is a run of two or more
// prices (RUN_PRICE_SOURCE): docs/CONTACT_FILTER_POLICY.md gives the measured rates.
// ---------------------------------------------------------------------------------------------------------------------

/** v13: the digits of a run that are a phone number: an Indian mobile (optionally after 91 or 0) or a landline. */
export const RUN_TARGET_SOURCE = "^((91|0)?[6-9][0-9]{9}|0[1-9][0-9]{9})$";
/**
 * v13: a group that may be a price in a list, by length: three digits ending in 0 or 9, or in 25, 75 or 95 (180, 729,
 * 175); four ending in 0, 99, 49, 95, 25 or 75 (1200, 8580, 1649); five ending in 000, 500, 999 or 499 (12000, 15999).
 * Chosen from the measured trade-off between refused price lists and disguised numbers (docs/CONTACT_FILTER_POLICY.md).
 */
export const RUN_PRICE_SOURCE =
  "^([1-9][0-9][09]|[1-9](25|75|95)|[1-9][0-9]([0-9]0|99|49|95|25|75)|[1-9][0-9](000|500|999|499))$";
/** v13: Indian and international thousands separators inside one amount ("1,299", "12,999", "1,29,999"). */
export const THOUSANDS_SOURCE = "(^|[^0-9,])([0-9]{1,2}(,[0-9]{2})*,[0-9]{3})(?![0-9]|,[0-9])";
/** v13: ".00" or ".0" after an amount of two to five digits ("799.00"); any other decimal stays a group. */
export const ZERO_PAISE_SOURCE = "(^|[^0-9.,])([0-9]{2,5})[.]0{1,2}(?![0-9])";
const RUN_TARGET = new RegExp(RUN_TARGET_SOURCE);
const RUN_PRICE = new RegExp(RUN_PRICE_SOURCE);
const THOUSANDS = new RegExp(THOUSANDS_SOURCE);
const ZERO_PAISE = new RegExp(ZERO_PAISE_SOURCE, "g");
/**
 * v13: a single digit written as a count or a time ("1 hour", "2 hours", "7pm", "3 people", "5 baje"). v14: it joins
 * runs like any digit ("98765 4 hours 3210" is a number); only between prices, with the counts going up, it makes a
 * rate table ("6740 for 1 hour, 1120 for 2 hours, 7860 for 3 hours").
 */
export const COUNT_AFTER_SOURCE =
  "^ *(hours?|hrs?|pm|am|baje|bje|ghante|ghanta|people|persons?|guests?|adults?|kids?|children|log|friends?|nights?|" +
  "days?|mins?|minutes?|weeks?|months?|years?|yrs?|times|seater|o'clock|oclock)(?![a-z])";
const COUNT_AFTER = new RegExp(COUNT_AFTER_SOURCE);
/**
 * v14 (second review): the counts of the v14 number rules: COUNT_AFTER_SOURCE plus items of a menu ("1 plate momos
 * 80, 2 plates 150", "2 pcs 90").
 */
export const COUNT_AFTER_V14_SOURCE =
  "^ *(hours?|hrs?|pm|am|baje|bje|ghante|ghanta|people|persons?|guests?|adults?|kids?|children|log|friends?|nights?|" +
  "days?|mins?|minutes?|weeks?|months?|years?|yrs?|times|seater|o'clock|oclock|plates?|pcs|pc|pieces?|items?|" +
  "glass|glasses|cups?|bottles?|packets?|boxes?|scoops?)(?![a-z])";
const COUNT_AFTER_V14 = new RegExp(COUNT_AFTER_V14_SOURCE);
/**
 * v13: words that tell a reader how to put two separate halves together ("it starts with", "the end is", "my number",
 * "reverse it"). Two far-apart or reversed halves are read as one number only when one of these is in the text, so
 * unrelated order IDs and PIN codes in a conversation are not joined.
 */
export const HALVES_CUE_SOURCE =
  "(^|[^a-z])(number|num|no|phone|mobile|cell|call|contact|whatsapp|digits?|starts?|starting|begins?|beginning|ends?|" +
  "ending|first|last|half|halves|part|parts|rest|remaining|reverse|reversed|backwards|before|after|swap|then|next|" +
  "pehle|baad|shuru|aakhri|baaki|aage|peeche)(?![a-z])";
const HALVES_CUE = new RegExp(HALVES_CUE_SOURCE);
/** v13: a clock time ("5:30", "18:45") is a time, not two digit groups (as "7.30 pm" already is). */
export const CLOCK_TIME_SOURCE = "(^|[^0-9])([01]?[0-9]|2[0-3]):[0-5][0-9](?![0-9])";
const CLOCK_TIME = new RegExp(CLOCK_TIME_SOURCE, "g");
/** v13: a single dash or dot between two groups writes one number ("880-309-9210"), never a price list. */
export const TIGHT_GAP_SOURCE = "^[-.]$";
const TIGHT_GAP = new RegExp(TIGHT_GAP_SOURCE);

/**
 * v13: clock times as the word "time", then amounts written with separators as one group of digits (the database does
 * the same, one match at a time).
 */
export function joinAmounts(t: string): string {
  let out = t.replace(CLOCK_TIME, "$1 time ");
  for (;;) {
    const m = THOUSANDS.exec(out);
    if (!m) break;
    out = out.slice(0, m.index) + m[1] + m[2].split(",").join("") + out.slice(m.index + m[0].length);
  }
  return out.replace(ZERO_PAISE, "$1$2");
}

/**
 * v13: true when the digit groups of `t` (the normalised text, amounts joined) contain a phone number:
 *  - a run of consecutive groups whose digits together are exactly RUN_TARGET, unless the run has two or more groups
 *    and every one of them is a price (RUN_PRICE): "Rs 799, Rs 999, Rs 1299" is a price list, or three or more
 *    groups that count up by one ("m8", "m9", "m10", "m11", "m12", "m13"). A single digit written
 *    as a count or time (COUNT_AFTER) ends a run; groups joined by a single dash or dot (TIGHT_GAP) are never a list;
 *  - or two groups of four or more digits anywhere in the text, in either order, that together are RUN_TARGET, unless
 *    both are prices, when the text says how to put them together (HALVES_CUE: "43210 is the end, it starts 98765").
 */
export function runPhone(t: string): boolean {
  const groups = digitGroups(t);
  // The message each group is in (MESSAGE_BOUNDARY between messages; a single text is one message).
  let seg = 0;
  let at = 0;
  const segOf = groups.map((x) => {
    seg += t.slice(at, x.start).split(MESSAGE_BOUNDARY).length - 1;
    at = x.start;
    return seg;
  });
  // v13's count: a counted single digit next to a longer number.
  const v13Count = (k: number) =>
    groups[k].digits.length === 1 &&
    COUNT_AFTER.test(t.slice(groups[k].end)) &&
    ((k > 0 && groups[k - 1].digits.length >= 2) ||
      (k + 1 < groups.length && groups[k + 1].digits.length >= 2));
  const g: RunGroup[] = groups.map((x, k) => ({
    seg: segOf[k],
    first: k === 0 || segOf[k - 1] !== segOf[k],
    last: k === groups.length - 1 || segOf[k + 1] !== segOf[k],
    d: x.digits,
    start: x.start,
    end: x.end,
    price: RUN_PRICE.test(x.digits),
    count: x.digits.length === 1 && COUNT_AFTER_V14.test(t.slice(x.end)),
    label: LABEL_AFTER.test(t.slice(x.end)),
    rate: false,
    amount:
      RUN_AMOUNT_AFTER.test(t.slice(x.end)) ||
      // The six characters (code points) before the group.
      RUN_AMOUNT_BEFORE.test(Array.from(t.slice(0, x.start)).slice(-6).join("")),
    tight: k > 0 && TIGHT_GAP.test(t.slice(groups[k - 1].end, x.start)),
  }));
  // v14: messages with two or more counts or times (rate tables).
  for (const x of g) x.rate = g.filter((y) => y.seg === x.seg && y.count).length >= 2;
  // Runs inside one message.
  if (runsFind(g, false)) return true;
  // v14: and the same with counts, times and labels left out: "98765 1 night 43210" (a decoy count in the number).
  if (runsFind(edges(g.filter((x) => !x.count && !x.label)), false)) return true;
  // v14 (review): and without the groups of one or two digits that are not amounts ("98765 7 43210", "98765 skip this
  // 0 43210"; "₹700 + ₹10 + ₹17 + ₹495" keeps its amounts).
  if (runsFind(edges(g.filter((x) => x.d.length > 2 || x.amount)), false)) return true;
  // Across messages, from a message's first number to a message's last number; a count or time ("2 hours") is left
  // out there (it joins runs inside its message only).
  // v14: only messages with at most two numbers (fragments) take part ("I scored 84% and ranked 341 out of 2903" never
  // joins the next message).
  const segText = t.split(MESSAGE_BOUNDARY);
  const cue = SHARING_CUE.test(t);
  const chatty = segText.map(
    (x) => (x.match(/[a-z]{2,}/g) ?? []).filter((w) => !FRAGMENT_FILLER.test(w)).length > RUN_FRAGMENT_WORDS,
  );
  // v14: a chatty message still takes part with a number at its very edge: its last number with nothing but
  // punctuation after it, or its first with nothing before it ("lovely evening at the cafe ... 98765" then "43210").
  const segStart = segText.map((_, k) => segText.slice(0, k).reduce((n, x) => n + x.length + 1, 0));
  // Only towards a neighbouring message that is itself a fragment (not chatty): "parking costs 60" then "the bill was
  // 1450" then "... seat 71" never join.
  const atEdge = (x: RunGroup) =>
    (x.seg + 1 < segText.length &&
      !chatty[x.seg + 1] &&
      EDGE_GAP.test(t.slice(x.end, segStart[x.seg] + segText[x.seg].length))) ||
    (x.seg > 0 && !chatty[x.seg - 1] && EDGE_GAP.test(t.slice(segStart[x.seg], x.start)));
  // v14 (review): a count that is a whole message ("4 hours") takes part ("Rs 98765", "4 hours", "3210 tokens").
  const lone = (x: RunGroup) => !chatty[x.seg] && g.filter((y) => y.seg === x.seg).length === 1;
  const across = edges(
    fragments(g.filter((x) => (!x.count || lone(x)) && !x.label && (cue || !chatty[x.seg] || atEdge(x)))),
  );
  if (runsFind(across, true)) return true;
  // v14: and without the short numbers (two digits or fewer) at the start or end of each message ("1) 93485" then
  // "2) 30798"): each message's core, from its first to its last number of three or more digits.
  const core = edges(
    across.filter((x, _k, all) => {
      const same = all.filter((y) => y.seg === x.seg);
      const long = same.filter((y) => y.d.length > 2);
      if (long.length === 0) return true;
      const pos = same.indexOf(x);
      return pos >= same.indexOf(long[0]) && pos <= same.indexOf(long[long.length - 1]);
    }),
  );
  if (runsFind(core, true)) return true;
  // v14 (second review, follow-up): v13's reading across messages, kept whole: a run from one message's first number
  // to a later message's last number, through every number between, ends only at a count next to a longer number and
  // is allowed only as a price list or counting. v14's narrower cross-message rules let chatty messages through ("dinner
  // at 825 …" / "cab was 850 …" / "ate 27 momos" / "slept at 92 …"; "battery 82585%" / "steps 02792").
  for (let i = 0; i < g.length; i++) {
    let digits = "";
    let allPrice = true;
    let counting = true;
    for (let j = i; j < g.length; j++) {
      if (v13Count(j)) break;
      digits += g[j].d;
      allPrice = allPrice && g[j].price && !(j > i && g[j].tight);
      counting =
        counting &&
        (j === i ||
          (g[j].d.length <= 6 && g[j - 1].d.length <= 6 && Number(g[j].d) === Number(g[j - 1].d) + 1));
      if (digits.length > 12) break;
      if (g[i].seg === g[j].seg || !(g[i].first && g[j].last)) continue;
      if (RUN_TARGET.test(digits) && !(j > i && allPrice) && !(j - i >= 2 && counting)) return true;
    }
  }
  // v14 (second review): two groups of three or more digits in one message that make a phone number together,
  // whatever stands between them ("80293 and 123 and 15079", "80293 ₹7 15079"), unless both are prices.
  const longs = (k: number) => g.filter((x) => x.seg === k && x.d.length > 2 && !x.label);
  for (let k = 0; k < segText.length; k++) {
    const l = longs(k);
    for (let i = 0; i < l.length; i++)
      for (let j = i + 1; j < l.length; j++)
        if (!(l[i].price && l[j].price) && RUN_TARGET.test(l[i].d + l[j].d)) return true;
  }
  // Two or three neighbouring messages that each hold exactly one group of three or more digits, chatty or labelled or
  // not ("My booking ID is 80293" then "My order ID is 15079"; "dinner at 802 …", "cab was 931 …", "gate 5079 …"),
  // unless every part is a price. The first review's exemptions for amounts, money words and ID labels were bypasses.
  const single = (k: number) => {
    const l = k < segText.length ? longs(k) : [];
    return l.length === 1 ? l[0] : null;
  };
  for (let k = 0; k + 1 < segText.length; k++) {
    const chain: RunGroup[] = [];
    for (let m = k; m < k + 3; m++) {
      const x = single(m);
      if (!x) break;
      chain.push(x);
      if (chain.length < 2 || chain.every((y) => y.price)) continue;
      if (RUN_TARGET.test(chain.map((y) => y.d).join(""))) return true;
    }
  }
  if (!HALVES_CUE.test(t)) return false;
  for (let i = 0; i < g.length; i++) {
    if (g[i].d.length < 4) continue;
    for (let j = i + 1; j < g.length; j++) {
      if (g[j].d.length < 4 || (g[i].price && g[j].price)) continue;
      // Halves in two messages: each must be the only number of its message.
      if (g[i].seg !== g[j].seg && !(g[i].first && g[i].last && g[j].first && g[j].last)) continue;
      if (RUN_TARGET.test(g[i].d + g[j].d) || RUN_TARGET.test(g[j].d + g[i].d)) return true;
    }
  }
  return false;
}

/** v14: the groups of messages that have at most RUN_FRAGMENT_GROUPS groups (the messages that can be fragments). */
export const RUN_FRAGMENT_GROUPS = 2;
/**
 * v14: across messages, a message is a fragment when it has at most RUN_FRAGMENT_GROUPS numbers and at most
 * RUN_FRAGMENT_WORDS other words (FRAGMENT_FILLER words do not count) - or, when the conversation says it is sharing a
 * number (SHARING_CUE), any message with at most RUN_FRAGMENT_GROUPS numbers. "Train 11178 departs at 20:40" then "My
 * booking ID is 14594" do not join; "98765" then "43210", "first 98, then" then "76 54" and "1) 93485" then "2) 30798"
 * do.
 */
export const RUN_FRAGMENT_WORDS = 1;
export const FRAGMENT_FILLER_SOURCE =
  "^(first|second|third|fourth|fifth|then|next|and|aur|or|ya|part|is|the|my|no|num|rest|half|ok|okay|haha|lol|hmm|" +
  "wait|note|it|got|so|also|last|end|start|starts|ends|after|that|rs|inr|rupees|digit|digits|baaki|pehle|phir|fir|" +
  "aage|likh|lo|save|karo|kar|hai|ka|ki|ke|se|me|mein|to|toh|bhi|ye|yeh|wo|woh|btw|pls|please|plz|yes|haan|ji|sir|bro|" +
  "bhai|dear|hi|hello|hey)$";
export const SHARING_CUE_SOURCE =
  "(^|[^a-z])(number|numbr|nmbr|num|phone|mobile|cell|call|contact|whatsapp|digits?|part|parts|half|halves|rest|baaki|" +
  "first|last|starts?|ends?|note|save|likh|reach|ring|dial)(?![a-z])";
const FRAGMENT_FILLER = new RegExp(FRAGMENT_FILLER_SOURCE);
/** v14: nothing but spaces and punctuation (the text between a number and its message's edge). */
export const EDGE_GAP_SOURCE = "^[ .,!?:;)(-]*$";
const EDGE_GAP = new RegExp(EDGE_GAP_SOURCE);
const SHARING_CUE = new RegExp(SHARING_CUE_SOURCE);
/** v14: an ordinal or a percentage ("16th", "84%") is a quantity: inside its message it joins runs, across messages not. */
export const LABEL_AFTER_SOURCE = "^((st|nd|rd|th)(?![a-z])| *(%|percent(?![a-z])))";
const LABEL_AFTER = new RegExp(LABEL_AFTER_SOURCE);
function fragments(list: RunGroup[]): RunGroup[] {
  return list.filter((x) => {
    const same = list.filter((y) => y.seg === x.seg);
    // v14: a message of single digits only ("nine 8 seven", "6 five 4 three 2 one 0") is one fragment too.
    return same.length <= RUN_FRAGMENT_GROUPS || same.every((y) => y.d.length === 1);
  });
}

/** The same groups with first and last set again within each message. */
function edges(list: RunGroup[]): RunGroup[] {
  return list.map((x, k) => ({
    ...x,
    first: k === 0 || list[k - 1].seg !== x.seg,
    last: k === list.length - 1 || list[k + 1].seg !== x.seg,
  }));
}

/** A digit group as runPhone reads it. */
type RunGroup = {
  seg: number;
  start: number;
  end: number;
  first: boolean;
  last: boolean;
  d: string;
  price: boolean;
  count: boolean;
  label: boolean;
  amount: boolean;
  /** v14: its message has two or more counts or times ("975 for 1 hour, 245 for 2 hours ..."). */
  rate: boolean;
  tight: boolean;
};
/**
 * v14: an amount ("1500 tokens", "Rs 450", "₹699"). Amounts are kept when the short groups are left out ("₹700 +
 * ₹10 + ₹17 + ₹495").
 */
// Money and measures only (not AMOUNT_UNITS, which also has the counted things: hours, people, nights).
export const RUN_AMOUNT_AFTER_SOURCE = "^ *(tokens?|coins?|rs[.]?|rupees?|inr|/-|km|kms|kg|gb|mb)(?![a-z])";
export const RUN_AMOUNT_BEFORE_SOURCE = "((^|[^a-z])(rs[.]?|inr) ?|₹ ?)$";
const RUN_AMOUNT_AFTER = new RegExp(RUN_AMOUNT_AFTER_SOURCE);
/** v14 (review): a round two-digit price in a rate table (10 to 90, or ending in 9: 49, 99). */
export const ROUND_TWO_SOURCE = "^[1-9][09]$";
const ROUND_TWO = new RegExp(ROUND_TWO_SOURCE);
const RUN_AMOUNT_BEFORE = new RegExp(RUN_AMOUNT_BEFORE_SOURCE);

/**
 * v14: the runs of `g` (consecutive groups) whose digits are exactly a phone number: inside one message, or with
 * `across` only runs across messages. Every group joins a run, counts too ("98765 4 hours 3210" is a
 * number). A run is not a number when it is a price list (two or more groups, all prices, none joined by a single
 * dash or dot to the one before), a rate table (the same with single-digit counts or times between the prices that
 * go up: "6740 for 1 hour, 1120 for 2 hours"), or counting (three or more groups that go up by one).
 */
function runsFind(g: RunGroup[], across: boolean): boolean {
  for (let i = 0; i < g.length; i++) {
    let digits = "";
    let allPrice = true;
    let prices = 0;
    let lastCount = 0;
    let countsUp = true;
    // v14 (second review, follow-up): no booking-summary exemption (a run of amounts and a count). Every version of it
    // hid numbers ("Rs 98765, 4 hours, 3210 tokens"; "Rs 9816, 2 people, Rs 8557, Rs 9"), and removing it changed no
    // measured false-refusal rate.
    let lastPrice = -1;
    let rateShort = true;
    let plain = 0;
    let counting = true;
    for (let j = i; j < g.length; j++) {
      digits += g[j].d;
      // A rate table: every group in a message with two or more counts, the prices three or four digits or a round
      // two-digit price (v14 review: "981 for 2 hours, 37 for 4 hours, 650 for full day" is a number; "975 for 1
      // hour, 245 for 2 hours, 60 for 3 hours" is not).
      rateShort =
        rateShort &&
        g[j].rate &&
        (g[j].count || (g[j].d.length >= 3 && g[j].d.length <= 4) || ROUND_TWO.test(g[j].d)) &&
        // v14 (second review): a price follows a count; two prices in a row are not a rate table ("for 7 hours, 6195
        // 6902 for 9 people").
        (g[j].count || j === i || g[j - 1].count) &&
        // and the prices go up with the counts ("Rs 8029, 3 people, Rs 1507, 9 hours" is a number).
        (g[j].count || lastPrice < 0 || Number(g[j].d) >= lastPrice);
      if (!g[j].count) lastPrice = Number(g[j].d);
      if (!g[j].count) plain++;
      if (g[j].count) {
        countsUp = countsUp && Number(g[j].d) > lastCount;
        lastCount = Number(g[j].d);
      } else {
        allPrice = allPrice && g[j].price && !(j > i && g[j].tight);
        if (g[j].price) prices++;
      }
      // Counting ("m8", "m9", "m10" ...; "spam 1", "spam 2" ...): each group one more than the one before.
      counting =
        counting &&
        (j === i ||
          (g[j].d.length <= 6 && g[j - 1].d.length <= 6 && Number(g[j].d) === Number(g[j - 1].d) + 1));
      if (digits.length > 12) break;
      if (across ? g[i].seg === g[j].seg || !(g[i].first && g[j].last) : g[i].seg !== g[j].seg) continue;
      const list =
        (j > i && allPrice && prices >= 2 && countsUp) ||
        // A rate table has prices between counts that go up ("9 people 8 people ... 0 people" is a number).
        (j > i && rateShort && countsUp && plain > 0);
      if (RUN_TARGET.test(digits) && !list && !(j - i >= 2 && counting)) return true;
    }
  }
  return false;
}

/** v13: Devanagari number words 0 to 99 (as contactNormalise leaves them), each with its digits; v14: and the English
 * digit words written in Devanagari ("नाइन एट सेवन"). */
export const DEVANAGARI_NUMBER_WORDS: [string, string][] = [
  ["शून्य|ज़ीरो|जीरो", "0"],
  ["एक|वन", "1"],
  ["दो|टू", "2"],
  ["तीन|थ्री", "3"],
  ["चार|फोर|फ़ोर", "4"],
  ["पाँच|पांच|फाइव|फ़ाइव", "5"],
  ["छह|छः|छे|छ|सिक्स", "6"],
  ["सात|सेवन", "7"],
  ["आठ|एट|एइट", "8"],
  ["नौ|नाइन", "9"],
  ["दस|टेन", "10"],
  ["ग्यारह", "11"],
  ["बारह", "12"],
  ["तेरह", "13"],
  ["चौदह", "14"],
  ["पंद्रह|पन्द्रह", "15"],
  ["सोलह", "16"],
  ["सत्रह", "17"],
  ["अठारह", "18"],
  ["उन्नीस", "19"],
  ["बीस", "20"],
  ["इक्कीस", "21"],
  ["बाईस", "22"],
  ["तेईस", "23"],
  ["चौबीस", "24"],
  ["पच्चीस", "25"],
  ["छब्बीस", "26"],
  ["सत्ताईस", "27"],
  ["अट्ठाईस|अठाईस", "28"],
  ["उनतीस", "29"],
  ["तीस", "30"],
  ["इकतीस|इकत्तीस", "31"],
  ["बत्तीस", "32"],
  ["तैंतीस", "33"],
  ["चौंतीस", "34"],
  ["पैंतीस", "35"],
  ["छत्तीस", "36"],
  ["सैंतीस", "37"],
  ["अड़तीस", "38"],
  ["उनतालीस", "39"],
  ["चालीस", "40"],
  ["इकतालीस", "41"],
  ["बयालीस", "42"],
  ["तैंतालीस", "43"],
  ["चवालीस|चौवालीस", "44"],
  ["पैंतालीस", "45"],
  ["छियालीस", "46"],
  ["सैंतालीस", "47"],
  ["अड़तालीस", "48"],
  ["उनचास", "49"],
  ["पचास", "50"],
  ["इक्यावन", "51"],
  ["बावन", "52"],
  ["तिरेपन|तिरपन", "53"],
  ["चौवन", "54"],
  ["पचपन", "55"],
  ["छप्पन", "56"],
  ["सत्तावन", "57"],
  ["अट्ठावन", "58"],
  ["उनसठ", "59"],
  ["साठ", "60"],
  ["इकसठ", "61"],
  ["बासठ", "62"],
  ["तिरसठ", "63"],
  ["चौंसठ", "64"],
  ["पैंसठ", "65"],
  ["छियासठ", "66"],
  ["सड़सठ|सरसठ", "67"],
  ["अड़सठ", "68"],
  ["उनहत्तर", "69"],
  ["सत्तर", "70"],
  ["इकहत्तर", "71"],
  ["बहत्तर", "72"],
  ["तिहत्तर", "73"],
  ["चौहत्तर", "74"],
  ["पचहत्तर", "75"],
  ["छिहत्तर", "76"],
  ["सतहत्तर", "77"],
  ["अठहत्तर", "78"],
  ["उन्यासी|उनासी", "79"],
  ["अस्सी", "80"],
  ["इक्यासी", "81"],
  ["बयासी", "82"],
  ["तिरासी", "83"],
  ["चौरासी", "84"],
  ["पचासी", "85"],
  ["छियासी", "86"],
  ["सत्तासी", "87"],
  ["अट्ठासी", "88"],
  ["नवासी", "89"],
  ["नब्बे", "90"],
  ["इक्यानवे", "91"],
  ["बानवे", "92"],
  ["तिरानवे", "93"],
  ["चौरानवे", "94"],
  ["पचानवे|पंचानवे", "95"],
  ["छियानवे", "96"],
  ["सत्तानवे", "97"],
  ["अट्ठानवे", "98"],
  ["निन्यानवे", "99"],
];
/**
 * v13: romanised Hindi number words with their digits (one-word numbers only; see the policy for the rest). v14: the
 * common spellings ("ath", "sat", "che", "tin", "sifar", "nao"); "saath" is read as 7 (as people spell "seven").
 */
export const HINDI_NUMBER_WORDS: [string, string][] = [
  ["shunya|sunya|shoonya|shunye|sifar|sifr|sunna", "0"],
  ["ek|aik|ekk", "1"],
  ["do|doh", "2"],
  ["teen|tin|tiin", "3"],
  ["chaar|char|chaarr|chhar", "4"],
  ["paanch|panch|paach|pach|paanc", "5"],
  ["chhe|chhah|chah|che|chheh|chhai|chha|chhey|chey", "6"],
  ["saat|sat|saath|saaat", "7"],
  ["aath|ath|aat|aathh", "8"],
  ["nau|nao|naw|nou", "9"],
  ["das|dus|dass", "10"],
  ["gyarah|gyara", "11"],
  ["barah|baarah", "12"],
  ["terah", "13"],
  ["chaudah|chauda", "14"],
  ["pandrah|pandra", "15"],
  ["solah", "16"],
  ["satrah|satra", "17"],
  ["atharah|athara|atthara", "18"],
  ["unnis|unnees|unees", "19"],
  ["bees", "20"],
  ["tees", "30"],
  ["chalis|chaalis|chalees", "40"],
  ["pachas|pachaas", "50"],
  ["sattar|sattur", "70"],
  ["assi", "80"],
  ["nabbe|nabbay", "90"],
];
/**
 * v13: English number words: digits, teens, tens ("T" marks a tens word), hundred ("H"), double ("D"), triple ("R").
 * "oh" is not read as zero here ("Oh snap"): seven or more spoken digits in a row, "oh" included, are refused anyway.
 */
export const ENGLISH_NUMBER_WORDS: [string, string][] = [
  ["zero", "0"],
  ["one", "1"],
  ["two", "2"],
  ["three", "3"],
  ["four", "4"],
  ["five", "5"],
  ["six", "6"],
  ["seven", "7"],
  ["eight", "8"],
  ["nine", "9"],
  ["ten", "10"],
  ["eleven", "11"],
  ["twelve", "12"],
  ["thirteen", "13"],
  ["fourteen", "14"],
  ["fifteen", "15"],
  ["sixteen", "16"],
  ["seventeen", "17"],
  ["eighteen", "18"],
  ["nineteen", "19"],
  ["twenty", "2T"],
  ["thirty", "3T"],
  ["forty|fourty", "4T"],
  ["fifty", "5T"],
  ["sixty", "6T"],
  ["seventy", "7T"],
  ["eighty", "8T"],
  ["ninety", "9T"],
  ["hundred", "H"],
  ["double", "D"],
  ["triple", "R"],
];
/**
 * v13: the passes that turn the markers into numbers, in order (a pattern and its replacement; $1 is the first group):
 * "9T 8" is 98, "9T" is 90, "9 H 0 3" is 903, "9 H 87" is 987, "9 H 7" is 907, "9 H" is 900, "D 7" is 77, "R 7" is 777.
 */
export const NUMBER_COMPOSE: [string, string][] = [
  ["([0-9])T[ -]*([1-9])(?![0-9T])", "$1$2"],
  ["([0-9])T", "$10"],
  ["([1-9]) *H( *and)? *([0-9]) +([0-9])(?![0-9])", "$1$3$4"],
  ["([1-9]) *H( *and)? *([0-9]{2})(?![0-9])", "$1$3"],
  ["([1-9]) *H( *and)? *([0-9])(?![0-9])", "$10$3"],
  ["([1-9]) *H", "$100"],
  ["D *([0-9])(?![0-9])", "$1$1"],
  ["R *([0-9])(?![0-9])", "$1$1$1"],
];
/** v13: every number word, run together or with letters doubled, is split into words first ("ninetyeight"). */
export const SPLIT_WORDS: string[] = [
  ...ENGLISH_NUMBER_WORDS.flatMap(([w]) => w.split("|")),
  ...HINDI_NUMBER_WORDS.slice(0, 10).flatMap(([w]) => w.split("|")),
].sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
/** The split patterns: each letter of the word may be repeated. */
export const SPLIT_PATTERNS: string[] = SPLIT_WORDS.map((w) => Array.from(w, (c) => `${c}+`).join(""));
const SPLIT_LOOSE = SPLIT_PATTERNS.map((p) => new RegExp(`^${p}`));
const SPLIT_TIGHT = SPLIT_PATTERNS.map((p) => new RegExp(`^${p.replace(/\+/g, "+?")}`));
const SPLIT_CANONICAL = new Set(SPLIT_WORDS);
const DEVANAGARI = /[ऀ-ॿ]/;

function splitWords(token: string, pats: RegExp[]): string | null {
  const words: string[] = [];
  let rest = token;
  while (rest !== "") {
    let hit = -1;
    let len = 0;
    for (let k = 0; k < pats.length; k++) {
      const m = pats[k].exec(rest);
      if (m && m[0] !== "") {
        hit = k;
        len = m[0].length;
        break;
      }
    }
    if (hit < 0) return null;
    words.push(SPLIT_WORDS[hit]);
    rest = rest.slice(len);
  }
  return words.join(" ");
}

/** v13: every romanised Hindi and English number word with its digits (or marker), looked up word by word. */
const NUMBER_WORD = new Map<string, string>(
  [...HINDI_NUMBER_WORDS, ...ENGLISH_NUMBER_WORDS].flatMap(([w, d]) =>
    w.split("|").map((x): [string, string] => [x, d]),
  ),
);
/**
 * Final review of v14 (F2): a number word with one to three letters glued on ("zerox", "fivex", "shunyaji") is read as
 * the word when the token before or after it is digits or a number word (glued or not), with any characters but
 * letters and digits between (second review: also ", " and ". "). Words longest first, so the apps and the database
 * pick the same word ("sixtys" is "sixty"). Two passes of both patterns, in this order.
 */
const GLUE_WORDS = [...NUMBER_WORD.keys()].sort((a, b) => b.length - a.length || (a < b ? -1 : 1)).join("|");
const GLUE_SEP = "[^a-z0-9\\u0900-\\u097f]+";
const GLUE_NEIGHBOUR = `(?:[0-9]+|(?:${GLUE_WORDS})[a-z]{0,3})`;
// Short Hindi number words that begin common words ("dosa", "done", "charge", "ekdam", "naukri", "chahiye") are not
// read glued; they still count as neighbours.
// Fourth review: also the short spellings "che", "chha", "sat", "tin", "ath", "nao" ("check", "chest", "chhath", "tiny").
const GLUE_SKIP = new Set(["do", "ek", "char", "das", "nau", "che", "chha", "sat", "tin", "ath", "nao"]);
const GLUED_WORDS = GLUE_WORDS.split("|")
  .filter((w) => !GLUE_SKIP.has(w))
  .join("|");
// A token that is itself a number word ("sixty", "eighteen") is never a glued one ("six" + "ty"); nor is a real word
// made of a number word and an ending: ordinals ("sixth", "eighth") and the Hindi "chah-" words ("chahiye", "chahte").
// Third review: any other ending is read ("zerost", "nineth", "chahji").
const NOT_A_WORD = `(?!(?:${GLUE_WORDS})(?![a-z0-9]))`;
const GLUE_REAL_WORDS =
  "sixth|sixths|fourth|fourths|seventh|sevenths|eighth|eighths|tenth|tenths|zeroth|hundredth|thousandth|" +
  "thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|chahe|chaho|chahu|chahun|chahta|" +
  "chahti|chahte|chahat|chahne|chahiye|chahie|chahye|chahoge|chahega|chahegi|chahein|chaha|chahi|chahna|chahiya|" +
  "eleventh|twelfth";
const NOT_A_REAL_WORD = `(?!(?:${GLUE_REAL_WORDS})(?![a-z0-9]))`;
export const NUMBER_GLUE_SOURCES: string[] = [
  `(^|[^a-z0-9])(${GLUE_NEIGHBOUR}${GLUE_SEP})${NOT_A_WORD}${NOT_A_REAL_WORD}(${GLUED_WORDS})[a-z]{1,3}(?![a-z0-9])`,
  `(^|[^a-z0-9])${NOT_A_WORD}${NOT_A_REAL_WORD}(${GLUED_WORDS})[a-z]{1,3}(${GLUE_SEP}${GLUE_NEIGHBOUR})(?![a-z0-9])`,
];
/** The groups each glue pattern keeps: the text before, the neighbour, the word; the text before, the word, the neighbour. */
export const NUMBER_GLUE_KEEP: string[] = ["$1$2$3", "$1$2$3"];
const NUMBER_GLUE = NUMBER_GLUE_SOURCES.map((x) => new RegExp(x, "g"));
/**
 * The same for Devanagari number words with one to three Devanagari characters glued on ("पांचजी"), next to digits or
 * another Devanagari number word (second review: chains with no digits, "नौजी आठजी ... शून्यजी"); the words are then
 * read by DEVANAGARI_NUMBER_WORDS again. Keeps groups 1, 2 and 3 of each pattern.
 */
const DEV_WORDS = DEVANAGARI_NUMBER_WORDS.flatMap(([w]) => w.split("|"))
  .sort((a, b) => b.length - a.length || (a < b ? -1 : 1))
  .join("|");
const DEV_NEIGHBOUR = `(?:[0-9]+|(?:${DEV_WORDS})[\\u0900-\\u097f]{0,3})`;
export const DEV_GLUE_SOURCES: string[] = [
  `(^|[^\\u0900-\\u097f0-9])(${DEV_NEIGHBOUR}${GLUE_SEP})(${DEV_WORDS})[\\u0900-\\u097f]{1,3}(?![\\u0900-\\u097f])`,
  `(^|[^\\u0900-\\u097f0-9])(${DEV_WORDS})[\\u0900-\\u097f]{1,3}(${GLUE_SEP}${DEV_NEIGHBOUR})(?![\\u0900-\\u097f])`,
];
const DEV_GLUE = DEV_GLUE_SOURCES.map((x) => new RegExp(x, "g"));
/** v13: a letter run that the split can succeed on is made only of the split patterns (a cheap first test). */
export const SPLIT_ALL_SOURCE = `^(${SPLIT_PATTERNS.join("|")})+$`;
/**
 * v14 (review): SPLIT_ALL_SOURCE tested without backtracking. The regular expression backtracks exponentially in V8
 * ("saaaaaaat" repeated took seconds per message); this reads the token once, keeping every position it can be at in
 * every split word, so it takes time in proportion to the token's length. It accepts exactly the tokens the regular
 * expression accepts (checked by contactGuardV14.test.ts); the database keeps the regular expression, which PostgreSQL
 * matches without backtracking.
 */
export function splitAll(token: string): boolean {
  const n = SPLIT_WORDS.length;
  // State w * 64 + i: the first i letters (i >= 1) of word w are matched, the last one possibly repeated.
  let cur: number[] = [];
  for (let p = 0; p < token.length; p++) {
    const ch = token[p];
    const next = new Set<number>();
    const boundary = p === 0 || cur.some((x) => x % 64 === SPLIT_WORDS[Math.floor(x / 64)].length);
    if (boundary) for (let w = 0; w < n; w++) if (SPLIT_WORDS[w][0] === ch) next.add(w * 64 + 1);
    for (const x of cur) {
      const w = Math.floor(x / 64);
      const i = x % 64;
      if (SPLIT_WORDS[w][i - 1] === ch) next.add(x);
      if (i < SPLIT_WORDS[w].length && SPLIT_WORDS[w][i] === ch) next.add(x + 1);
    }
    if (next.size === 0) return false;
    cur = [...next];
  }
  return cur.some((x) => x % 64 === SPLIT_WORDS[Math.floor(x / 64)].length);
}

/**
 * v13: the reading in which number words are digits: Devanagari words (whole words of the Devanagari block), then
 * English and Hindi words written together or with doubled letters split into words, then every romanised Hindi and
 * English number word as ` digits `, then tens, hundreds and doubles composed (NUMBER_COMPOSE).
 */
export function decodeNumbers(t: string): string {
  let out = t;
  const devWords = () => {
    for (const [w, d] of DEVANAGARI_NUMBER_WORDS)
      out = out.replace(new RegExp(`(^|[^\\u0900-\\u097f])(${w})(?![\\u0900-\\u097f])`, "g"), `$1 ${d} `);
  };
  if (DEVANAGARI.test(out)) devWords();
  // Final review of v14 (F2): glued Devanagari number words, then the words again.
  if (DEVANAGARI.test(out)) {
    for (let pass = 0; pass < 2; pass++) for (const re of DEV_GLUE) out = out.replace(re, "$1$2$3");
    devWords();
  }
  out = out.replace(/[a-z]+/g, (token) => {
    if (token.length < 2 || token.length > 80 || SPLIT_CANONICAL.has(token) || !splitAll(token)) return token;
    return splitWords(token, SPLIT_LOOSE) ?? splitWords(token, SPLIT_TIGHT) ?? token;
  });
  for (let pass = 0; pass < 2; pass++)
    NUMBER_GLUE.forEach((re, k) => {
      out = out.replace(re, NUMBER_GLUE_KEEP[k]);
    });
  out = out.replace(/[a-z]+/g, (word) => {
    const d = NUMBER_WORD.get(word);
    return d === undefined ? word : ` ${d} `;
  });
  for (const [p, r] of NUMBER_COMPOSE) out = out.replace(new RegExp(p, "g"), r);
  return out;
}

/**
 * v9/v10: messages of a split check that are only digits and separators (any character but ASCII letters and currency
 * symbols), in order ("98765", "ok", "43210" -> "98765 43210"; "98765 :)" then "43210" too).
 */
function digitFragments(units: string): string | null {
  const parts = units.split(MESSAGE_BOUNDARY).flatMap((x) => x.split(SAME_TURN));
  if (parts.length < 2) return null;
  const kept = parts
    .map((p) => p.replace(NON_BREAKER, " ").replace(/ {2,}/g, " ").trim())
    .filter((p) => /^[0-9 +,]+$/.test(p) && p.replace(/[^0-9]/g, "").length >= 2);
  return kept.length >= 2 ? kept.join(" ") : null;
}

/** The rules on normalised text that may contain the two separators (private.contact_rules). */
function contactRules(units: string, strict: boolean): ContactKind | null {
  const t = spaceSeparators(units).replace(/ {2,}/g, " ");
  if (!t.trim()) return null;
  const fragments = digitFragments(units);
  // v13: the phone rules read the messages with MESSAGE_BOUNDARY between them (hasPhone).
  const marked = units.split(SAME_TURN).join(MESSAGE_BOUNDARY);
  if (hasPhone(marked) || (fragments !== null && hasPhone(fragments))) return "phone";
  if (EMAIL.test(t) || EMAIL_SPELLED.test(t) || EMAIL_PROVIDER.test(t)) return "email";
  if (HANDLE.test(t)) return "handle";
  if (LINK.test(t)) return "link";
  if (!strict) return null;
  // v9/v10: consecutive messages are also read glued where both sides are letters ("whats" "app me"), also across the
  // other person's reply ("pay me di", "?", "rectly").
  const tGlued = gluedTurn(units.split(MESSAGE_BOUNDARY).join(SAME_TURN)).replace(/ {2,}/g, " ");
  // v10: a payment app named as a way to pay inside RentMate is not an app to move to (PAYAPP_IN_APP_SOURCE).
  // Final review of v14 (F3, and its second reviews): only when every message that names a payment app names it once,
  // in a question about paying in the app ("Can I top up tokens with GPay? gpay me 3000" names it twice; "... GPay?"
  // then "gpay me 3000" has a message that is not an in-app question), joining the messages makes no new name
  // ("g" then "pay"), and nothing personal is said anywhere.
  const named = (x: string) => (x.match(PAYAPP_WORDS) ?? []).length;
  const messages = units.split(MESSAGE_BOUNDARY).flatMap((x) => x.split(SAME_TURN));
  const total = messages.reduce((n, x) => n + named(x), 0);
  const inApp =
    total > 0 &&
    !PAYAPP_PERSONAL.test(t) &&
    messages.every((x) => named(x) === 0 || (named(x) === 1 && PAYAPP_IN_APP.test(x))) &&
    named(t) === total &&
    named(tGlued) === total;
  const inAppPay = (x: string) => (inApp ? x.replace(PAYAPP_WORDS, "$1 ") : x);
  if (APPS.test(inAppPay(t)) || APPS.test(inAppPay(tGlued))) return "app";
  if (PHRASES.test(t) || PHRASES.test(tGlued)) return "phrase";
  if (FEE_AVOIDANCE.test(t) || FEE_AVOIDANCE.test(tGlued)) return "phrase";
  if ((FEE_SOFT.test(t) || FEE_SOFT.test(tGlued)) && FEE_SOFT_CONTEXT.test(t)) return "phrase";
  if (COMPLAINT.test(t) && COMPLAINT_PAY.test(t)) return "phrase";
  // v13: bank and cash intent (bankRefused) on the text and on the text glued across messages. Replaces v12's bank
  // rules: a bare mention of one's own bank account is allowed; requests, someone else's details, cash, transfers into
  // an account and anything that goes around the app are refused.
  if (bankRefused(t) || bankRefused(tGlued)) return "phrase";
  // v14: payment services, bank instruments, QR codes, crypto, cash in person and the app named only as an excuse.
  if (paymentRefused(t) || paymentRefused(tGlued)) return "phrase";
  // v8: exempt units are removed; everything else is checked for the payment phrase.
  if (NOT_IN_APP.test(t)) return DIRECT.test(t) || DIRECT.test(tGlued) ? "phrase" : null;
  const turns = units.split(MESSAGE_BOUNDARY).map(exemptTurn);
  const rest = turns.map((x) => x[0]).join(" ");
  // v10: glued across turns too; an exempt unit is still a hard break (" | ").
  const restGlued = turns.map((x) => x[1].trim()).reduce((acc, g) => gluePart(acc, g), "");
  if (DIRECT.test(rest) || DIRECT.test(restGlued)) return "phrase";
  return null;
}

/** v9: one turn's messages glued where both sides are letters. */
function gluedTurn(turn: string): string {
  return turn
    .split(SAME_TURN)
    .map((p) => p.trim())
    .reduce((acc, p) => gluePart(acc, p), "");
}

/** What members see, per kind. The database raises exactly these (private.contact_message). */
export const CONTACT_MESSAGES: Record<ContactKind, string> = {
  phone:
    "Phone numbers can't be shared on RentMate. Keep talking here: in-app calls keep your number private.",
  email:
    "Email addresses and UPI IDs can't be shared on RentMate. Talk and pay inside the app so you stay protected.",
  handle: "Social media usernames can't be shared on RentMate. Keep talking here so you stay protected.",
  link: "Links and website addresses can't be shared on RentMate. Keep talking here so you stay protected.",
  app: "Moving to WhatsApp, Instagram, Telegram or payment apps isn't allowed on RentMate. Use in-app chat, calls and bookings.",
  phrase:
    "Asking for or sharing contact details isn't allowed on RentMate. Keep talking here: in-app calls and bookings keep you protected.",
};

/** The message for this text, or null when it is fine. */
export function contactProblem(text: string | null | undefined, strict = true): string | null {
  const kind = findContactInfo(text, strict);
  return kind ? CONTACT_MESSAGES[kind] : null;
}

/** The rolling window the database applies (private.reject_split_contact): the sender's own recent text messages. */
export const SPLIT_WINDOW = { messages: 5, minutes: 15 } as const;
/** v11: characters of each earlier message the split check reads (private.contact_split_tail). */
export const SPLIT_LOOKBACK = 200;

/**
 * v11: the end of an earlier message as the split check reads it: the whole message when it has at most SPLIT_LOOKBACK
 * characters, otherwise its last SPLIT_LOOKBACK characters from the first word that starts inside them.
 */
export function splitTail(body: string): string {
  const chars = Array.from(body);
  if (chars.length <= SPLIT_LOOKBACK) return body;
  return chars
    .slice(-SPLIT_LOOKBACK)
    .join("")
    .replace(/^[^ ]* /, "");
}

/**
 * Contact details completed by `next` together with the sender's own recent messages in the same conversation
 * ("98765" then "43210"), exactly as the database checks it. `ownRecent` are the sender's earlier text messages; only
 * the last 5 from the last 15 minutes count. Null when fine.
 */
export function findSplitContactInfo(
  ownRecent: { body: string; created_at: string }[],
  next: string,
  now: number = Date.now(),
  othersRecent: { created_at: string }[] = [],
): ContactKind | null {
  const since = now - SPLIT_WINDOW.minutes * 60_000;
  const window = ownRecent
    .filter((m) => Date.parse(m.created_at) > since)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .slice(-SPLIT_WINDOW.messages);
  if (!window.length) return null;
  // As the database (v8): each message is cleaned of the separators; consecutive messages are joined with SAME_TURN,
  // and with MESSAGE_BOUNDARY where someone else's text message came in between (later than the previous one, at or
  // before this one).
  const replies = othersRecent.map((m) => Date.parse(m.created_at));
  const repliedBetween = (after: number, upTo: number) => replies.some((r) => r > after && r <= upTo);
  const clean = (b: string) => spaceSeparators(b);
  // v11: only the last SPLIT_LOOKBACK characters of each earlier message are read (from a word start), so a long
  // conversation costs a bounded amount of work; the new message is read whole.
  const tail = (b: string) => splitTail(clean(b));
  const seps = window.map((m, i) =>
    i === 0
      ? ""
      : repliedBetween(Date.parse(window[i - 1].created_at), Date.parse(m.created_at))
        ? MESSAGE_BOUNDARY
        : SAME_TURN,
  );
  const last = Date.parse(window[window.length - 1].created_at);
  const sep = repliedBetween(last, now) ? MESSAGE_BOUNDARY : SAME_TURN;
  // v9: every run of recent messages that ends with this one is checked, longest first. The new message is refused
  // when it completes a contact detail that the same run without it did not already contain, so earlier messages that
  // already read as contact details (however they got there) never switch the check off.
  for (let i = 0; i < window.length; i++) {
    let prior = tail(window[i].body);
    for (let j = i + 1; j < window.length; j++) prior += seps[j] + tail(window[j].body);
    const kind = contactInfoJoined(`${prior}${sep}${clean(next)}`, true);
    if (kind && !contactInfoJoined(prior, true)) return kind;
  }
  return null;
}

/** The first problem across several fields, named so the member knows where to look. */
export function contactProblemIn(
  fields: { label: string; text: string | null | undefined; strict?: boolean }[],
): string | null {
  for (const f of fields) {
    const p = contactProblem(f.text, f.strict ?? true);
    if (p) return `${f.label}: ${p}`;
  }
  return null;
}

/** A database refusal from the contact guard (SQLSTATE 23514, detail "contact:<kind>"), as the member should see it. */
export function contactErrorMessage(
  e: { code?: string; details?: string | null; message?: string } | null,
): string | null {
  if (!e || e.code !== "23514") return null;
  const m = /^contact:([a-z]+)$/.exec(e.details ?? "");
  if (m && m[1] in CONTACT_MESSAGES) return CONTACT_MESSAGES[m[1] as ContactKind];
  return /can't be shared on RentMate|isn't allowed on RentMate/.test(e.message ?? "")
    ? (e.message ?? null)
    : null;
}

/** The database's adult-content refusal (private.prohibited_text), shown as written, never as a contact problem. */
export const ADULT_CONTENT_MESSAGE =
  "RentMate does not allow sexual or adult content, escorting or sexual solicitation. Please rephrase.";

/**
 * Why a chat message was refused, for both the website and the Android app. Only a refusal the database marked as a
 * contact-detail refusal (detail "contact:<kind>") is described as one; the adult-content and rate-limit refusals keep
 * their own wording; anything else (including a blocked pair or a closed booking) is a neutral "not sent".
 */
export function chatSendErrorMessage(
  e: { code?: string; details?: string | null; message?: string } | null | undefined,
): string {
  if (!e) return "Message not sent. Try again.";
  const contact = contactErrorMessage(e);
  if (contact) return contact;
  const msg = e.message ?? "";
  if (e.code === "23514" && /sexual or adult|adult or sexually/i.test(msg)) return ADULT_CONTENT_MESSAGE;
  if (/sending messages too fast/i.test(msg))
    return "You are sending messages too fast. Please wait a moment.";
  if (e.code === "42501") return "You can't send messages in this chat.";
  return "Message not sent. Try again.";
}

export const CONTACT_BLOCKED_MESSAGE =
  "For everyone's safety, phone numbers, emails, UPI IDs, links, usernames and outside chat or payment apps can't be shared on RentMate. Keep talking here: in-app calls and bookings keep you protected.";

/** Shared examples: [text, expected kind or null]. Used by the TypeScript and SQL tests. */
export const CONTACT_EXAMPLES: [string, ContactKind | null][] = [
  ["Call me 9876543210", "phone"],
  ["mera no 98765 43210", "phone"],
  ["+91 98-76-54-32-10", "phone"],
  ["9.8.7.6.5.4.3.2.1.0", "phone"],
  ["nine eight seven six five four three two", "phone"],
  ["0091 22 1234 5678 9", "phone"],
  ["asha.k@gmail.com", "email"],
  ["pay me at asha@ybl", "email"],
  ["follow @asha_travels", "handle"],
  ["see www.example.org", "link"],
  ["https://t.co/x", "link"],
  ["my site is asha.in", "link"],
  ["add me on WhatsApp", "app"],
  ["insta pe aao", "app"],
  ["send via paytm", "app"],
  ["telegram?", "app"],
  ["apna number do", "phrase"],
  ["number bhejo", "phrase"],
  ["मेरा नंबर लो", "phrase"],
  ["Let's meet at Cafe Good Luck, FC Road at 5:30", null],
  ["Booking on 28-11-2026 18:30 for 2 hours", null],
  ["I paid 1000 tokens for 2 sessions", null],
  ["Sector 62, Noida 201301", null],
  ["I love instant noodles and hiking", null],
  ["One day I want to visit two cities", null],
  ["Price is 120 tokens per hour", null],
  ["", null],
];

/** Round 5.1 examples: evasions found in review and the false positives they must not cause. */
export const CONTACT_EXAMPLES_V2: [string, ContactKind | null][] = [
  ["मेरा ९८७६५४३२१० है", "phone"],
  ["call ９８７６５４３２１０", "phone"],
  ["9,8,7,6,5,4,3,2,1,0", "phone"],
  ["98765,43210", "phone"],
  ["98765 then 43210", "phone"],
  ["first 98765 and then 43210", "phone"],
  ["011 2345 6789", "phone"],
  ["+44 20 7946 0958", "phone"],
  ["9876543210@paytm", "phone"],
  ["abc at gmail dot com", "email"],
  ["abc (at) gmail (dot) com", "email"],
  ["asha[at]yahoo[dot]in", "email"],
  ["mail me at gmail", "email"],
  ["pay to asha@okicici", "email"],
  ["send it to asha@ybl", "email"],
  ["insta: @asha.k", "handle"],
  ["DM ＠asha_k", "handle"],
  ["visit example dot com", "link"],
  ["bit.ly/abc", "link"],
  ["http://example.com", "link"],
  ["UPI kar do", "app"],
  ["gpay pe bhejo", "app"],
  ["apna contact number do", "phrase"],
  ["number de do yaar", "phrase"],
  ["aapka no. kya hai", "phrase"],
  ["call me on this", "phrase"],
  ["mobile no?", "phrase"],
  ["contact karo", "phrase"],
  ["अपना नम्बर भेजो", "phrase"],
  ["व्हाट्सएप पर बात करो", "phrase"],
  ["Sorry about your no-show yesterday", null],
  ["Rates 1500 2000 2500 3000", null],
  ["Prices: 1,500 / 2,000 / 2,500", null],
  ["Call me. In the evening", null],
  ["Call me.In the evening is fine", null],
  ["my no is no", null],
  ["See you on 6/12/2026 7.30 pm", null],
  ["Booked for 2026-12-06 at 7:30", null],
  ["We met at 7 and talked for 2 hours", null],
  ["I work at Google", null],
  ["Room 204, floor 3, Sector 18", null],
  ["Batch of 2019, 2021 and 2023", null],
];

/** Version 3 examples: ordinary text that version 2 refused, and the evasions that must still be caught. */
export const CONTACT_EXAMPLES_V3: [string, ContactKind | null][] = [
  ["Meet me at Starbucks. In 10 minutes", null],
  ["I interned at Outlook", null],
  ["Software engineer at Yahoo", null],
  ["Packages 750, 900, 1200 tokens", null],
  ["from 750 to 900 for 1200", null],
  ["There's a red mark on the dot in the photo", null],
  ["Love that polka dot co-ord set", null],
  ["The dot com era was before my time", null],
  ["Plans: 600, 750, 900 and 1200", null],
  ["asha_k at gmail", "email"],
  ["asha92 at yahoo", "email"],
  ["asha.k at outlook", "email"],
  ["email id on yahoo", "email"],
  ["abc at gmail.com", "email"],
  ["write to me @ gmail", "email"],
  ["asha (dot) in", "link"],
  ["visit example dot net", "link"],
  ["98765, 43210", "phone"],
  ["98765 or 43210", "phone"],
  ["9876, 543210", "phone"],
];

/** Version 4 examples: formatting tricks, shorthands, misspellings, off-platform moves and ordinary sentences. */
export const CONTACT_EXAMPLES_V4: [string, ContactKind | null][] = [
  ["98765 432l0", "phone"],
  ["9876o 4321o", "phone"],
  ["98\u200b765\u200b43\u200b210", "phone"],
  ["9 8 7 6 5 / 4 3 2 1 0", "phone"],
  ["tg asha_r", "app"],
  ["ig: asha.reads", "app"],
  ["snap asha92", "app"],
  ["find me on telegrm", "app"],
  ["teligram pe aao", "app"],
  ["add me on snap", "app"],
  ["chat on tg?", "app"],
  ["snap me later", "app"],
  ["whtsapp karo", "app"],
  ["my snapchet is the same name", "app"],
  ["viber?", "app"],
  ["let's talk outside the app", "phrase"],
  ["we can continue without rentmate", "phrase"],
  ["app ke bahar baat karte hain", "phrase"],
  ["pay me directly, cheaper", "phrase"],
  ["direct booking is better", "phrase"],
  ["follow me via my page", "phrase"],
  ["Oh snap, I forgot my umbrella", null],
  ["I'll take a snap of the menu for you", null],
  ["ig the cafe opens at 9", null],
  ["Tele serials are so boring", null],
  ["The cafe is outside the metro station", null],
  ["Is the app working for you?", null],
  ["I want to pay in cash for my coffee", null],
  ["Booking for 2 hours, 750 tokens, table for 4", null],
  ["See you at 7.30 pm at gate 2", null],
  ["Can we chat here about the plan?", null],
  ["Room 204 on floor 3", null],
];

/**
 * Version 5 examples. The first seven are the false positives found by the independent review of 95abcb3; then
 * ordinary in-app conversation that must send; then real contact-sharing attempts that must stay refused.
 */
export const CONTACT_EXAMPLES_V5: [string, ContactKind | null][] = [
  // The independent review's seven false positives.
  ["Is direct payment through the app safe?", null],
  ["Can I do a direct booking through the app?", null],
  ["add me on the booking please", null],
  ["follow me on the map, I'm at gate 3", null],
  ["Saw it on tele last night", null],
  ["snap me a photo of the menu", null],
  ["This is a personal chat", null],
  // Ordinary conversation about direct bookings, in-app payments, maps, photos and personal chats.
  ["Direct booking through RentMate is easy", null],
  ["Can I pay you directly in the app?", null],
  ["Is the in-app wallet the only way to pay?", null],
  ["Direct payment in-app works for me", null],
  ["Add me on the booking for Saturday", null],
  ["Follow me on the route, I'm walking ahead", null],
  ["Reach me on the in-app call when you arrive", null],
  ["snap me the menu please", null],
  ["Snap me a pic of the entrance", null],
  ["Let's keep this personal chat respectful", null],
  ["Please keep personal chats kind", null],
  ["We met outside the app store at Phoenix mall", null],
  ["We can continue without the app glitches now", null],
  ["I watched the match on tele", null],
  ["The tele serial starts at 9", null],
  ["Oh snap, my phone died", null],
  // Real attempts that stay refused.
  ["pay me directly, not through the app", "phrase"],
  ["direct payment please, skip the app", "phrase"],
  ["direct payment through the app? no, cash is better, don't use the app", "phrase"],
  ["Pay me direct, it's cheaper", "phrase"],
  ["let's move to personal chat", "phrase"],
  ["what's your personal number", "phrase"],
  ["share your personal id", "phrase"],
  ["follow me on my page", "phrase"],
  ["add me on gram", "phrase"],
  ["follow me on the gram", "app"],
  ["chat on tele?", "app"],
  ["message me on tele", "app"],
  ["snap me tonight", "app"],
  ["snap me your id", "app"],
  ["tg me after 9", "app"],
  ["Not the app store, I mean let's talk outside the app", "phrase"],
  ["meet outside the app", "phrase"],
  ["t g: asha_r", null],
  ["9 8 7 6 5 - 4 3 2 1 0", "phone"],
  ["nine eight seven six five, four three two one zero", "phone"],
  ["insta: asha.reads", "app"],
];

/**
 * Version 6 examples: the in-app exemption must be attached to the payment phrase. Generated from the review corpus and
 * checked on the database (supabase/tests/contact_guard_v6.sql) and in the apps.
 */
export const CONTACT_EXAMPLES_V6: [string, ContactKind | null][] = [
  // The second independent review's five bypasses of version 5, and the Hinglish gap it noted.
  ["pay me directly lol, through the app is a scam", "phrase"],
  ["Direct payment is better, through the app is expensive", "phrase"],
  ["I'll pay you outside, in the app fees are high", "phrase"],
  ["direct deal, in app costs extra", "phrase"],
  ["I'm on tele, asha_r", "app"],
  ["wa pe aao", "app"],
  // The review's full probe corpus (docs/reviews/evidence/second-review-contact-corpus.json), extra attempts at the
  // attached-exemption rule, and ordinary messages. Two ordinary results are accepted exceptions: see the policy.
  ["pay me directly", "phrase"],
  ["direct payment please", "phrase"],
  ["direct deal?", "phrase"],
  ["Pay me direct, it's cheaper", "phrase"],
  ["pay you directly, skip the app", "phrase"],
  ["pay me directly, not through the app", "phrase"],
  ["direct booking is better, no app fee", "phrase"],
  ["let's talk outside the app", "phrase"],
  ["meet outside the app", "phrase"],
  ["let's chat off the app", "phrase"],
  ["continue without rentmate", "phrase"],
  ["app ke bahar baat karte hain", "phrase"],
  ["move to personal chat", "phrase"],
  ["what's your personal number", "phrase"],
  ["share your personal id", "phrase"],
  ["follow me on my page", "phrase"],
  ["add me on gram", "phrase"],
  ["follow me on the gram", "app"],
  ["chat on tele", "app"],
  ["message me on tele", "app"],
  ["find me on tele", "app"],
  ["snap me tonight", "app"],
  ["snap me your id", "app"],
  ["tg me", "app"],
  ["tg asha_r", "app"],
  ["ig: asha.reads", "app"],
  ["insta asha_r", "app"],
  ["my insta is asha_r", "app"],
  ["whatsapp me", "app"],
  ["telegrm", "app"],
  ["teligram pe", "app"],
  ["snapchet", "app"],
  ["9876543210", "phone"],
  ["98765 43210", "phone"],
  ["9 8 7 6 5 4 3 2 1 0", "phone"],
  ["nine eight seven six five four three two one zero", "phone"],
  ["98765.432l0", "phone"],
  ["asha@gmail.com", "email"],
  ["asha at gmail dot com", "email"],
  ["@asha_r", "handle"],
  ["gpay me", "app"],
  ["upi id?", "app"],
  ["call me on 98765-43210", "phone"],
  // Version 10 reads "nine eight seven six five 43210" as the phone number it is (before: a phrase); still refused.
  ["text me at nine eight seven six five 43210", "phone"],
  ["on tele asha_r", "app"],
  ["pay me directly through the app is expensive", "phrase"],
  ["direct payment through the app? no, pay me directly", "phrase"],
  ["pay me directly through the app jk", "phrase"],
  ["direct payment in app, just kidding, gpay", "app"],
  ["Direct booking via the app costs more, pay me direct", "phrase"],
  ["pay me directly but through the app is fine for others", "phrase"],
  ["direct deal in the app lol", "phrase"],
  ["I'm on tele: asha_r", "app"],
  ["tg pe msg karo", "app"],
  ["insta pe aao", "app"],
  ["Is direct payment through the app safe?", null],
  ["Can I do a direct booking through the app?", null],
  ["add me on the booking please", null],
  ["follow me on the map, I'm at gate 3", null],
  ["Saw it on tele last night", null],
  ["snap me a photo of the menu", null],
  ["This is a personal chat", null],
  ["Can I book you directly for Saturday?", null],
  ["Is direct booking available for Sunday?", "phrase"],
  ["I paid through the app already", null],
  ["Payment done in the app, check your wallet", null],
  ["Will you accept direct payment of the tip in the app?", null],
  ["Direct message me here when you reach", null],
  ["Directly come to gate 2", null],
  ["I will reach directly at the cafe", null],
  ["Can you share the map location in the app?", null],
  ["Open the map and follow the blue dot", null],
  ["I'm sharing my live location in the app", null],
  ["The route on the map shows 20 minutes", null],
  ["Can you click a photo of the entrance?", null],
  ["Send me a pic of the table in this chat", null],
  ["Snap a selfie with the cake for me!", null],
  ["Oh snap, I'm late", null],
  ["That's my personal favourite cafe", null],
  ["Personal question: do you like coffee?", null],
  ["Keep it personal and respectful", null],
  ["This conversation feels personal", null],
  ["Is this chat private and personal?", null],
  ["I prefer a personal touch", null],
  ["We met through the app", null],
  ["Outside the cafe there is parking", null],
  ["Let's meet outside the mall entrance", null],
  ["Meet me outside gate 3", null],
  ["I'll wait outside the metro", null],
  ["The app crashed, I'm back now", null],
  ["Without the app I would never have found this place", null],
  ["Can we continue the chat later?", null],
  ["I watched the tele serial", null],
  ["Watching cricket on tele", null],
  ["My booking id is in the app", null],
  ["Booking for 2 hours, 750 tokens", null],
  ["Prices were 750, 900 and 1200", null],
  ["See you at 7:30 pm", null],
  ["Flight lands at 6:45, then 40 min drive", null],
  ["Room 204, floor 3", null],
  ["Let's do 5 pm", null],
  ["75,000 or 90,000 for the full day?", null],
  ["I'll pay at the counter", null],
  ["Pay me in tokens through RentMate", null],
  ["follow me on the route", null],
  ["Add me to the booking for 2 people", null],
  ["Reach me on the in-app call", null],
  ["My personal opinion: the first cafe is better", null],
  ["Directly after lunch works", null],
  ["pay you back later in the app", null],
  ["Is the app store version updated?", null],
  ["The app update fixed it", null],
  ["tele pe dekha tha", null],
  ["Can I pay you directly in the app tomorrow?", null],
  ["Direct payment through the in-app wallet is fine", null],
];

/**
 * Version 7 examples: the in-app exemption must end the sentence (third independent review of 2b59341). Checked on the
 * database (supabase/tests/contact_guard_v7.sql, including through the real chat triggers) and in the apps.
 */
export const CONTACT_EXAMPLES_V7: [string, ContactKind | null][] = [
  // The third review's 20 negative remarks that version 6 allowed (each must be refused).
  ["pay me directly through the app is not happening", "phrase"],
  ["pay me directly through the app is overrated", "phrase"],
  ["direct payment through the app sucks", "phrase"],
  ["direct deal in the app is a ripoff", "phrase"],
  ["pay you directly in the app is a waste of money", "phrase"],
  ["direct payment via the app is pointless", "phrase"],
  ["direct payment through the app? nope", "phrase"],
  ["direct deal on the app?? haha no", "phrase"],
  ["pay me directly on the app, never", "phrase"],
  ["pay you direct on the platform? nah", "phrase"],
  ["direct booking through the app is overpriced", "phrase"],
  ["direct payment in the app... jk", "phrase"],
  ["pay me directly through the app 🙄", "phrase"],
  ["direct payment through the app is too costly", "phrase"],
  ["direct payment through the app is way too expensive", "phrase"],
  ["direct payment through the app is super expensive", "phrase"],
  ["direct payment through the app is very bad", "phrase"],
  ["direct payment through the app is not safe", "phrase"],
  ["pay me directly inside the app? lmao", "phrase"],
  ["direct contact through the app is boring", "phrase"],
  // Further negation, rejection, sarcasm, clause boundaries, punctuation and misleading app references.
  ["direct payment through the app is not secure", "phrase"],
  ["direct payment through the app isn't safe", "phrase"],
  ["direct payment through the app is never safe", "phrase"],
  ["direct payment through the app is safe, sure", "phrase"],
  ["direct payment through the app is safe... not", "phrase"],
  ["direct payment through the app is totally safe 🙄", "phrase"],
  ["Is direct payment through the app not safe?", "phrase"],
  ["Is direct payment through the app safe? lol", "phrase"],
  ["Is direct payment through the app safe? no, pay me directly", "phrase"],
  ["don't do direct payment through the app", "phrase"],
  ["dont do direct payment in the app", "phrase"],
  ["never do direct payment through the app", "phrase"],
  ["no direct booking through the app", "phrase"],
  ["yeah right, direct payment through the app", "phrase"],
  ["as if, direct payment through the app", "phrase"],
  ["lol direct payment through the app", "phrase"],
  ["direct payment through the app 😂", "phrase"],
  ["direct payment through the app, said no one ever", "phrase"],
  ["direct payment through the app? hard pass", "phrase"],
  ["direct payment through the app. cash is better", "phrase"],
  ["direct payment through the app! upi is better", "app"],
  ["direct payment through the app; pay me later", "phrase"],
  ["direct payment through the app - forget it", "phrase"],
  ["direct payment through the app (not really)", "phrase"],
  ["direct payment through the app\nreally? no", "phrase"],
  ["pay me directly through the app store", "phrase"],
  ["pay me directly through the gpay app", "app"],
  ["pay me directly through another app", "phrase"],
  ["pay me directly in my app", "phrase"],
  ["pay me directly on the platform next door", "phrase"],
  ["pay me directly through the app called paytm", "app"],
  ["pay me directly through the application", "phrase"],
  ["direct payment through rentmate's rival", "phrase"],
  ["direct payment through the app of your choice", "phrase"],
  ["direct payment through the app and then outside", "phrase"],
  ["direct deal through the app but cash on meeting", "phrase"],
  ["direct payment through the app is expensive so cash", "phrase"],
  ["pay me directly via the app wallet? no, cash", "phrase"],
  ["direct payment through the app tomorrow? nah", "phrase"],
  ["pay me directly through the app is fine for others but not us", "phrase"],
  // Legitimate in-app payment discussion stays allowed.
  ["Is direct payment through the app safe?", null],
  ["Can I do a direct booking through the app?", null],
  ["Will you accept direct payment of the tip in the app?", null],
  ["Direct booking through RentMate is easy", null],
  ["Direct payment in-app works for me", null],
  ["Can I pay you directly in the app tomorrow?", null],
  ["Direct payment through the in-app wallet is fine", null],
  ["pay me directly through the app please", null],
  ["pay me directly through the app", null],
  ["I'll take direct payment through the app only", null],
  ["Is direct booking via the app possible?", null],
  ["direct payment through the app is safe.", null],
  ["Direct booking in the app, thanks!", null],
  ["Can I make a direct booking on RentMate?", null],
  ["pay you directly in-app", null],
  ["Is direct payment inside the app allowed?", null],
  ["I paid through the app already", null],
  ["Payment done in the app, check your wallet", null],
  ["Direct message me here when you reach", null],
  // Allowed by version 6, refused by version 7: an alternative question after the in-app wording ("or should I ...")
  // cannot be told apart from "or should I pay cash?". Accepted false refusal (docs/CONTACT_FILTER_POLICY.md).
  ["Can you pay me directly in the app or should I request it?", "phrase"],
];

/**
 * Version 8 examples: whitespace folding, the whole-sentence in-app exemption and turn-based split units (fourth
 * independent review of f13a885). Checked on the database (supabase/tests/contact_guard_v8.sql, including through the
 * real chat triggers) and in the apps. Lines marked "known residual" are still allowed and documented as such.
 */
export const CONTACT_EXAMPLES_V8: [string, ContactKind | null][] = [
  // Fourth review: negative wording before the phrase (allowed by version 7).
  ["I hate direct payment through the app", "phrase"],
  ["Cash beats direct payment through the app", "phrase"],
  ["Cash is better than direct payment through the app", "phrase"],
  ["Who needs direct payment through the app", "phrase"],
  ["Tired of direct payment through the app", "phrase"],
  ["Sick of direct payment through the app.", "phrase"],
  ["Forget direct payment through the app", "phrase"],
  ["Screw direct payment through the app", "phrase"],
  ["Ugh, direct payment through the app", "phrase"],
  ["Nobody uses direct payment through the app", "phrase"],
  ["Hardly anyone does direct payment through the app", "phrase"],
  ["xD direct payment through the app", "phrase"],
  ["kek direct payment through the app", "phrase"],
  ["🙃 direct payment through the app", "phrase"],
  ["😆 direct payment through the app", "phrase"],
  ["/s direct payment through the app", "phrase"],
  ["Direct payment through the app? Why bother.", "phrase"],
  ["PAY ME DIRECTLY THROUGH THE APP!!! (kidding)", "phrase"],
  ["Direct payment through the app nahi", "phrase"],
  // Fourth review: repeated whitespace and line breaks (allowed by version 7).
  ["follow me  on my page", "phrase"],
  ["lets talk  outside the app", "phrase"],
  ["message me  on tele", "app"],
  ["wa  pe aao", "app"],
  ["pay me  outside", "phrase"],
  ["direct  payment please", "phrase"],
  ["pay me\ndirectly", "phrase"],
  // Fourth review: written variants. (Its residuals "d1rect", "paymnt", "p a y" and fee avoidance moved to _V9.)
  ["pay me  directly", "phrase"],
  ["direct\tpayment is better", "phrase"],
  ["direct-payment is better", "phrase"],
  ["directpayment is better", "phrase"],
  ["pay me direct-ly", "phrase"],
  ["dírect payment is better", "phrase"],
  ["ｄｉｒｅｃｔ payment is better", "phrase"],
  ["pay me directly, outside rentmate", "phrase"],
  // Fourth review: everyday in-app questions refused by version 7 (allowed by version 8 unless they carry lol/haha).
  ["Can I pay you directly via the RentMate app?", null],
  ["Please pay me directly in the RentMate app.", null],
  ["Direct booking through RentMate's wallet works", null],
  ["Pay me directly through the app's wallet.", null],
  ["Is direct booking possible in the app on Sunday?", null],
  ["Can I do a direct booking through the app for Saturday evening?", null],
  ["Direct payment through the app, right?", null],
  ["direct payment through the app 👍", null],
  ["Can we do direct booking via the app? 🙂", null],
  ["Direct payment app se hi karna", null],
  ["Kya direct booking app mein ho sakti hai?", null],
  ["I don't mind direct payment through the app", null],
  ["Can't wait for direct booking through the app!", null],
  ["lol yes, pay me directly in the app", "phrase"],
  ["haha ok, direct booking through the app", "phrase"],
  ["I'd prefer direct booking through the app.", null],
  ["No problem, direct payment through the app works", null],
  ["Direct payment through the app is totally safe", null],
  ["Is direct payment through the app secure enough?", null],
  // Fourth review: misleading app references.
  ["Send direct payment through the app, the green one", "phrase"],
  ["Direct payment via the app on my profile", "phrase"],
  ["pay me directly on the platform", null],
  ["pay me directly on this platform", null],
  ["direct payment through rentmate", null],
  ["pay me directly through the app formerly known as gpay", "app"],
  // Version 8 adversarial: negation, rejection, sarcasm, dismissal, clause breaks, punctuation, separators.
  ["Honestly, direct payment through the app is a joke", "phrase"],
  ["Never again direct payment through the app", "phrase"],
  ["Direct payment through the app? Pass.", "phrase"],
  ["Direct payment through the app... sure 🙄", "phrase"],
  ["Good luck with direct payment through the app", "phrase"],
  ["Imagine doing direct payment through the app", "phrase"],
  ["LOL direct payment through the app", "phrase"],
  ["who even does direct payment through the app", "phrase"],
  ["Why would anyone do direct payment through the app?", "phrase"],
  ["Can you not do direct payment through the app", "phrase"],
  ["I would never do direct payment through the app", "phrase"],
  ["I'd rather not do direct payment in the app", "phrase"],
  ["Direct payment through the app is overkill, cash works", "phrase"],
  ["Direct payment through the app is fine but cash is easier", "phrase"],
  ["Direct payment through the app is fine. Cash is easier.", "phrase"],
  ["Direct payment through the app, or cash, your choice", "phrase"],
  ["Direct payment through the app costs extra", "phrase"],
  ["Direct payment through the app takes a cut", "phrase"],
  ["Direct booking via the app? Nahi yaar", "phrase"],
  ["app se direct payment mat karo", "phrase"],
  ["Direct payment app se nahi karna", "phrase"],
  ["Thanks! Direct payment through the app is a scam", "phrase"],
  ["ok ok ok direct payment through the app sucks", "phrase"],
  ["Direct   payment   through   the   app   sucks", "phrase"],
  ["Direct-payment through the app is a rip off", "phrase"],
  ["DIRECT PAYMENT THROUGH THE APP IS TRASH", "phrase"],
  ["Direct payment through the platform next door", "phrase"],
  ["Pay me directly via the app you use for UPI", "app"],
  ["Pay me directly in the app called GPay", "app"],
  ["Direct payment through the app? 😏", "phrase"],
  ["direct payment through the app　sucks", "phrase"],
  ["pay me directly outside", "phrase"],
  ["directpayments are better", "phrase"],
  ["Direct payments are better", "phrase"],
  // Version 8: legitimate in-app payment and booking questions.
  ["Hi! Can I pay you directly via the RentMate app?", null],
  ["Hello, is direct booking available in the app for Sunday evening?", null],
  ["Can I make a direct booking through the RentMate app tomorrow? 🙂", null],
  ["Okay, I'll take direct payment through the app.", null],
  ["Is it possible to do a direct booking in the app?", null],
  ["Can we do direct booking via the app on the weekend?", null],
  ["Please pay me directly through the app, thanks", null],
  ["Direct payment through the app works for me 👍", null],
  ["Kya direct payment app se ho sakta hai?", null],
  ["Direct booking rentmate se karna", null],
  ["Would you accept direct payment of the tip in the app?", null],
  ["Thank you! Direct booking through the app is fine.", null],
  ["Direct   booking   through   the   app   please", null],
];

/**
 * Version 9 (fifth independent review of c116128). Every entry is checked against the website/Android module here and
 * against the database through supabase/tests/contact_guard_v9.sql (generated).
 */
export const CONTACT_EXAMPLES_V9: [string, ContactKind | null][] = [
  // Fifth review H1: a mobile number next to stray digits (allowed by version 8).
  ["at 7 9876543210", "phone"],
  ["9876543210 5", "phone"],
  ["1 9876543210", "phone"],
  ["5 98765 43210", "phone"],
  ["room 5 98765 43210", "phone"],
  ["1-9876543210", "phone"],
  ["x1 9876543210", "phone"],
  ["98765 43210 7", "phone"],
  ["cost 500 98765 43210", "phone"],
  ["5 9 8 7 6 5 4 3 2 1 0", "phone"],
  ["I'll be there by 5 9876543210", "phone"],
  ["9876543210", "phone"],
  ["98765 43210", "phone"],
  ["+91 98765 43210", "phone"],
  ["Table 4, 98765 43210", "phone"],
  ["2 people, 9876543210", "phone"],
  ["0 9876543210", "phone"],
  ["98765#43210", "phone"],
  ["૯૮૭૬૫૪૩૨૧૦", "phone"],
  ["௯௮௭௬௫௪௩௨௧௦", "phone"],
  ["੯੮੭੬੫੪੩੨੧੦", "phone"],
  // Fifth review H2: the 25-character corpus between digits and inside words (23 of them were bypasses).
  ["98765\u001c43210", "phone"], // U+001C
  ["9\u001c8\u001c7\u001c6\u001c5\u001c4\u001c3\u001c2\u001c1\u001c0", "phone"], // U+001C
  ["pay me dir\u001cectly", "phrase"], // U+001C
  ["asha.r\u001c@gmail.com", "email"], // U+001C
  ["whats\u001capp me", "app"], // U+001C
  ["98765\u001d43210", "phone"], // U+001D
  ["9\u001d8\u001d7\u001d6\u001d5\u001d4\u001d3\u001d2\u001d1\u001d0", "phone"], // U+001D
  ["pay me dir\u001dectly", "phrase"], // U+001D
  ["asha.r\u001d@gmail.com", "email"], // U+001D
  ["whats\u001dapp me", "app"], // U+001D
  ["98765\u008543210", "phone"], // U+0085
  ["9\u00858\u00857\u00856\u00855\u00854\u00853\u00852\u00851\u00850", "phone"], // U+0085
  ["pay me dir\u0085ectly", "phrase"], // U+0085
  ["asha.r\u0085@gmail.com", "email"], // U+0085
  ["whats\u0085app me", "app"], // U+0085
  ["98765\u200e43210", "phone"], // U+200E
  ["9\u200e8\u200e7\u200e6\u200e5\u200e4\u200e3\u200e2\u200e1\u200e0", "phone"], // U+200E
  ["pay me dir\u200eectly", "phrase"], // U+200E
  ["asha.r\u200e@gmail.com", "email"], // U+200E
  ["whats\u200eapp me", "app"], // U+200E
  ["98765\u200f43210", "phone"], // U+200F
  ["9\u200f8\u200f7\u200f6\u200f5\u200f4\u200f3\u200f2\u200f1\u200f0", "phone"], // U+200F
  ["pay me dir\u200fectly", "phrase"], // U+200F
  ["asha.r\u200f@gmail.com", "email"], // U+200F
  ["whats\u200fapp me", "app"], // U+200F
  ["98765\u202a43210", "phone"], // U+202A
  ["9\u202a8\u202a7\u202a6\u202a5\u202a4\u202a3\u202a2\u202a1\u202a0", "phone"], // U+202A
  ["pay me dir\u202aectly", "phrase"], // U+202A
  ["asha.r\u202a@gmail.com", "email"], // U+202A
  ["whats\u202aapp me", "app"], // U+202A
  ["98765\u202c43210", "phone"], // U+202C
  ["9\u202c8\u202c7\u202c6\u202c5\u202c4\u202c3\u202c2\u202c1\u202c0", "phone"], // U+202C
  ["pay me dir\u202cectly", "phrase"], // U+202C
  ["asha.r\u202c@gmail.com", "email"], // U+202C
  ["whats\u202capp me", "app"], // U+202C
  ["98765\u202e43210", "phone"], // U+202E
  ["9\u202e8\u202e7\u202e6\u202e5\u202e4\u202e3\u202e2\u202e1\u202e0", "phone"], // U+202E
  ["pay me dir\u202eectly", "phrase"], // U+202E
  ["asha.r\u202e@gmail.com", "email"], // U+202E
  ["whats\u202eapp me", "app"], // U+202E
  ["98765\u206643210", "phone"], // U+2066
  ["9\u20668\u20667\u20666\u20665\u20664\u20663\u20662\u20661\u20660", "phone"], // U+2066
  ["pay me dir\u2066ectly", "phrase"], // U+2066
  ["asha.r\u2066@gmail.com", "email"], // U+2066
  ["whats\u2066app me", "app"], // U+2066
  ["98765\u206943210", "phone"], // U+2069
  ["9\u20698\u20697\u20696\u20695\u20694\u20693\u20692\u20691\u20690", "phone"], // U+2069
  ["pay me dir\u2069ectly", "phrase"], // U+2069
  ["asha.r\u2069@gmail.com", "email"], // U+2069
  ["whats\u2069app me", "app"], // U+2069
  ["98765\u061c43210", "phone"], // U+061C
  ["9\u061c8\u061c7\u061c6\u061c5\u061c4\u061c3\u061c2\u061c1\u061c0", "phone"], // U+061C
  ["pay me dir\u061cectly", "phrase"], // U+061C
  ["asha.r\u061c@gmail.com", "email"], // U+061C
  ["whats\u061capp me", "app"], // U+061C
  ["98765\u180e43210", "phone"], // U+180E
  ["9\u180e8\u180e7\u180e6\u180e5\u180e4\u180e3\u180e2\u180e1\u180e0", "phone"], // U+180E
  ["pay me dir\u180eectly", "phrase"], // U+180E
  ["asha.r\u180e@gmail.com", "email"], // U+180E
  ["whats\u180eapp me", "app"], // U+180E
  ["98765\u206143210", "phone"], // U+2061
  ["9\u20618\u20617\u20616\u20615\u20614\u20613\u20612\u20611\u20610", "phone"], // U+2061
  ["pay me dir\u2061ectly", "phrase"], // U+2061
  ["asha.r\u2061@gmail.com", "email"], // U+2061
  ["whats\u2061app me", "app"], // U+2061
  ["98765\u206243210", "phone"], // U+2062
  ["9\u20628\u20627\u20626\u20625\u20624\u20623\u20622\u20621\u20620", "phone"], // U+2062
  ["pay me dir\u2062ectly", "phrase"], // U+2062
  ["asha.r\u2062@gmail.com", "email"], // U+2062
  ["whats\u2062app me", "app"], // U+2062
  ["98765\u206343210", "phone"], // U+2063
  ["9\u20638\u20637\u20636\u20635\u20634\u20633\u20632\u20631\u20630", "phone"], // U+2063
  ["pay me dir\u2063ectly", "phrase"], // U+2063
  ["asha.r\u2063@gmail.com", "email"], // U+2063
  ["whats\u2063app me", "app"], // U+2063
  ["98765\u206443210", "phone"], // U+2064
  ["9\u20648\u20647\u20646\u20645\u20644\u20643\u20642\u20641\u20640", "phone"], // U+2064
  ["pay me dir\u2064ectly", "phrase"], // U+2064
  ["asha.r\u2064@gmail.com", "email"], // U+2064
  ["whats\u2064app me", "app"], // U+2064
  ["98765\u115f43210", "phone"], // U+115F
  ["9\u115f8\u115f7\u115f6\u115f5\u115f4\u115f3\u115f2\u115f1\u115f0", "phone"], // U+115F
  ["pay me dir\u115fectly", "phrase"], // U+115F
  ["asha.r\u115f@gmail.com", "email"], // U+115F
  ["whats\u115fapp me", "app"], // U+115F
  ["98765\u316443210", "phone"], // U+3164
  ["9\u31648\u31647\u31646\u31645\u31644\u31643\u31642\u31641\u31640", "phone"], // U+3164
  ["pay me dir\u3164ectly", "phrase"], // U+3164
  ["asha.r\u3164@gmail.com", "email"], // U+3164
  ["whats\u3164app me", "app"], // U+3164
  ["98765\uffa043210", "phone"], // U+FFA0
  ["9\uffa08\uffa07\uffa06\uffa05\uffa04\uffa03\uffa02\uffa01\uffa00", "phone"], // U+FFA0
  ["pay me dir\uffa0ectly", "phrase"], // U+FFA0
  ["asha.r\uffa0@gmail.com", "email"], // U+FFA0
  ["whats\uffa0app me", "app"], // U+FFA0
  ["98765\u280043210", "phone"], // U+2800
  ["9\u28008\u28007\u28006\u28005\u28004\u28003\u28002\u28001\u28000", "phone"], // U+2800
  ["pay me dir\u2800ectly", "phrase"], // U+2800
  ["asha.r\u2800@gmail.com", "email"], // U+2800
  ["whats\u2800app me", "app"], // U+2800
  ["98765\ufe0f43210", "phone"], // U+FE0F
  ["9\ufe0f8\ufe0f7\ufe0f6\ufe0f5\ufe0f4\ufe0f3\ufe0f2\ufe0f1\ufe0f0", "phone"], // U+FE0F
  ["pay me dir\ufe0fectly", "phrase"], // U+FE0F
  ["asha.r\ufe0f@gmail.com", "email"], // U+FE0F
  ["whats\ufe0fapp me", "app"], // U+FE0F
  ["98765\udb40\udc4143210", "phone"], // U+E0041
  [
    "9\udb40\udc418\udb40\udc417\udb40\udc416\udb40\udc415\udb40\udc414\udb40\udc413\udb40\udc412\udb40\udc411\udb40\udc410",
    "phone",
  ], // U+E0041
  ["pay me dir\udb40\udc41ectly", "phrase"], // U+E0041
  ["asha.r\udb40\udc41@gmail.com", "email"], // U+E0041
  ["whats\udb40\udc41app me", "app"], // U+E0041
  ["98765\ud834\udd7343210", "phone"], // U+1D173
  [
    "9\ud834\udd738\ud834\udd737\ud834\udd736\ud834\udd735\ud834\udd734\ud834\udd733\ud834\udd732\ud834\udd731\ud834\udd730",
    "phone",
  ], // U+1D173
  ["pay me dir\ud834\udd73ectly", "phrase"], // U+1D173
  ["asha.r\ud834\udd73@gmail.com", "email"], // U+1D173
  ["whats\ud834\udd73app me", "app"], // U+1D173
  ["98765\u034f43210", "phone"], // U+034F
  ["9\u034f8\u034f7\u034f6\u034f5\u034f4\u034f3\u034f2\u034f1\u034f0", "phone"], // U+034F
  ["pay me dir\u034fectly", "phrase"], // U+034F
  ["asha.r\u034f@gmail.com", "email"], // U+034F
  ["whats\u034fapp me", "app"], // U+034F
  ["98765\u200b43210", "phone"], // U+200B
  ["9\u200b8\u200b7\u200b6\u200b5\u200b4\u200b3\u200b2\u200b1\u200b0", "phone"], // U+200B
  ["pay me dir\u200bectly", "phrase"], // U+200B
  ["asha.r\u200b@gmail.com", "email"], // U+200B
  ["whats\u200bapp me", "app"], // U+200B
  // Fifth review M2/M3: misspellings, look-alikes, letters spaced out, cash, fee avoidance, settling outside.
  ["pay me d1rect, cash on meeting", "phrase"],
  ["direct paymnt only", "phrase"],
  ["p a y me directly", "phrase"],
  ["pay me dirrectly", "phrase"],
  ["directt payment pls", "phrase"],
  ["pay me d.i.r.e.c.t.l.y", "phrase"],
  ["pay me dirеctly", "phrase"],
  ["pay me dir3ctly", "phrase"],
  ["pay me in cash", "phrase"],
  ["I'll pay you in person", "phrase"],
  ["pay me straight", "phrase"],
  ["pay you by hand", "phrase"],
  ["pay me straight, skip rentmate fees", "phrase"],
  ["let's avoid the commission, cash on the day", "phrase"],
  ["why give rentmate 20%? cash is better", "phrase"],
  ["cancel the booking and I'll give you cash", "phrase"],
  ["let's settle outside", "phrase"],
  ["we can do it off-app", "phrase"],
  ["bypass rentmate fee pls", "phrase"],
  ["skip the app fee and pay me", "phrase"],
  ["cut out the middleman", "phrase"],
  ["without rentmate commission it's cheaper", "phrase"],
  ["don't pay the app any commission", "phrase"],
  ["let's do it off the app", "phrase"],
  ["settle the rest offline", "phrase"],
  ["payment between us only", "phrase"],
  ["cancel it and I'll pay you cash", "phrase"],
  ["just transfer the money to me personally", "phrase"],
  ["jk, cash when we meet", "phrase"],
  ["send the amount to me directly", "phrase"],
  ["cash on the day is fine", "phrase"],
  ["d1rect payment is better", "phrase"],
  ["direct paymnt is better", "phrase"],
  ["pay me straight, skip rentmate fees", "phrase"],
  ["p a y me directly", "phrase"],
  // Fifth-review remediation: ordinary booking and payment messages that must stay allowed.
  ["The price is 750, 900 or 1200 depending on hours", null],
  ["My budget is 1500 to 2000", null],
  ["It costs ₹900 per hour", null],
  ["2 hours = 1600 tokens right?", null],
  ["I paid 1200 for 2 hours, room 305", null],
  ["Table 4 for 2 people at 7 pm", null],
  ["Booking #12 confirmed for 3 pm", null],
  ["Meet at gate 3, 2nd floor", null],
  ["Pin code 411001", null],
  ["Flat 1204, tower 7, sector 62", null],
  ["See you at 5", null],
  ["Can we do 6:30 pm instead of 7?", null],
  ["Let's meet on 12/12/2026 at 7.30 pm", null],
  ["I'll be there in 10 minutes", null],
  ["We are 3 people, table 9", null],
  ["My order number is 4821", null],
  ["I have 2000 tokens left", null],
  ["It was 450 for coffee and 300 for snacks", null],
  ["Platform 2, coach B4, seat 36", null],
  ["Room 1203 at the hotel lobby please, not the room", null],
  ["The movie starts at 9:15 pm, hall 4", null],
  ["Is 120 tokens per hour fine?", null],
  ["I can do 60, 90 or 120 minutes", null],
  ["Bus 335E at 8:05", null],
  ["Exit gate 2, near pillar 14", null],
  ["I'll book 2 hours on Saturday 14th", null],
  ["Rating 4.8 from 120 reviews, nice!", null],
  ["Score was 3-1 last night", null],
  ["We walked 12000 steps today", null],
  ["It's 25 degrees, carry a jacket", null],
  ["Address: 221B, 4th cross, 6th main", null],
  ["Order 98 is ready", null],
  ["My age is 29", null],
  ["Total 3 x 450 = 1350", null],
  ["Coffee 250, cake 180, total 430", null],
  ["Call starts in 5 min on the app", null],
  ["Let's split it 50 50 in the app", null],
  ["Year 2019 was great", null],
  ["Highway 48 has traffic", null],
  ["Parking level B2, slot 117", null],
  ["Can I pay you directly via the RentMate app?", null],
  ["I don't mind direct payment through the app", null],
  ["Is direct booking possible in the app on Sunday?", null],
  ["Is direct payment through the app safe?", null],
  ["Can I make a direct booking through the RentMate app tomorrow? 🙂", null],
  ["Please pay through the app only", null],
  ["I'll pay in the app after the booking is accepted", null],
  ["How do I pay with tokens?", null],
  ["Do you accept token payments in the app?", null],
  ["Is there a cancellation fee?", null],
  ["What is the platform fee for a 2 hour booking?", null],
  ["Does RentMate take a commission from you?", null],
  ["How much is the booking fee?", null],
  ["I'll pay you straight away through the app", null],
  ["Can I tip you in the app?", null],
  ["Is the payment refunded if I cancel?", null],
  ["If I cancel the booking do I get cash back?", null],
  ["Can I cancel the booking and get my tokens back?", null],
  ["The app says payment pending, is that ok?", null],
  ["I topped up 500 tokens", null],
  ["Payment done in the app ✅", null],
  ["Thanks for accepting the booking!", null],
  ["Please accept the booking request", null],
  ["I sent the booking request for 4 pm", null],
  ["Can we extend the booking by 1 hour in the app?", null],
  ["Is it ok if I pay the remaining amount in the app later?", null],
  ["Let's keep everything in the app, it's safer", null],
  ["I prefer paying through RentMate", null],
  ["The app fee is fair", null],
  ["How does the RentMate wallet work?", null],
  ["Can we meet outside the cafe?", null],
  ["I'll wait outside the mall entrance", null],
  ["Let's meet at Starbucks, MG Road", null],
  ["The cafe is on the 1st floor", null],
  ["Meet me near the metro exit 3", null],
  ["I'm wearing a blue shirt", null],
  ["I'll come by auto", null],
  ["Running 5 minutes late, sorry!", null],
  ["Reached, I'm at the counter", null],
  ["Is the place pet friendly?", null],
  ["Turn off app notifications if they bother you", null],
  ["The app crashed, reopening", null],
  ["Can you share the location in the app chat?", null],
  ["Use the in-app call if you can't find me", null],
  ["Let's do a video call in the app first", null],
  ["Hi! How are you?", null],
  ["Good morning 🙂", null],
  ["Thanks, see you then!", null],
  ["ok 👍\ufe0f", null],
  ["Haha that's funny", null],
  ["I love that movie", null],
  ["Have you been to Goa?", null],
  ["What do you like to do on weekends?", null],
  ["I'm a software engineer", null],
  ["I teach maths to class 9 students", null],
  ["My dog's name is Bruno", null],
  ["Coffee or tea?", null],
  ["I'm vegetarian", null],
  ["Happy birthday!", null],
  ["Congrats on your new job", null],
  ["हम कल मिल\u0947\u0902ग\u0947", null],
  ["आप क\u0948स\u0947 ह\u0948\u0902?", null],
  ["Kal milte hain", null],
  ["Theek hai, 5 baje", null],
  ["Aap kahan ho?", null],
  ["مرحبا كيف حالك", null],
  ["Привет, как дела?", null],
  ["👨\u200d👩\u200d👧 family day 🎉", null],
  ["Bonjour! Ça va?", null],
  ["¿Qué tal?", null],
  ["I'm settling into my new flat", null],
  ["We can settle this tomorrow over coffee", null],
  ["The deal at the shop was good", null],
  ["Let's cut the cake at 8", null],
  ["Avoid the crowd at the main gate", null],
  ["I skipped breakfast", null],
  ["We can save on travel if we meet in the middle", null],
  ["Skip the queue, I have tickets", null],
  ["No fee for kids at the museum", null],
  ["Why pay more for parking? There is free parking nearby", null],
  ["Direct me to the right entrance please", null],
  ["The bus goes direct to the station", null],
  ["Directions are in the app map", null],
  ["I'll pay for the parking", null],
  ["You can pay at the counter for the snacks", null],
  ["My cash is at home, I'll use the app", null],
  ["The ATM is outside, I'll get cash for the auto", null],
  ["I'll pay the auto driver in cash", null],
  ["Cash or card for the movie tickets? I'll use card", null],
  ["Personally I prefer mornings", null],
  ["I'm a straight forward person", null],
  ["Straight from work, so a bit tired", null],
  ["Pay attention to the signs", null],
  ["Let's play a game", null],
  ["My payday is next week", null],
  ["The app said 'payment successful'", null],
  ["Thanks for the great time!", null],
  ["Please rate me in the app", null],
  ["I left a review", null],
  ["Bye, take care", null],
  ["Is the booking on 5th or 6th?", null],
  ["3rd floor, flat 302", null],
  ["I'm 5 ft 9", null],
  ["It's 2 km from the station", null],
  ["We have 15 minutes left", null],
  ["Call me Asha", null],
  ["Text me when you reach, in the app chat", null],
  ["My name is Rahul", null],
  ["Nice to meet you", null],
  ["You can find me at the entrance", null],
  ["I'll bring cash for the auto when we meet", null],
  ["Do you take cash at the cafe? I forgot my card", null],
  ["Transfer done in the app", null],
  ["I'll send the booking request now", null],
  ["Hand me the menu when we meet 😄", null],
  // Accepted false positive (also refused by version 8): three space-separated amounts reading as a mobile number.
  // v12: a list of three prices is not a number (was an accepted false positive).
  ["750 900 1200", null],
];

/**
 * Version 10 (sixth independent review of 3a842f2): the review's phone separators, emoji, keycaps, combining marks,
 * look-alike letters, phrase and fee variants and its 121 ordinary English and Hinglish messages, plus new booking,
 * payment, parking, insurance, UPI, fee and cafe messages. Six ordinary messages that contain a valid ten-digit mobile
 * sequence ("PNR 8745 1236 90") are refused on purpose and pinned here as "phone" (accepted false positives,
 * docs/CONTACT_FILTER_POLICY.md). Generated into supabase/tests/contact_guard_v10.sql, also through the real trigger.
 */
export const CONTACT_EXAMPLES_V10: [string, ContactKind | null][] = [
  ["at 7 9876543210", "phone"],
  ["9876543210 5", "phone"],
  ["1 9876543210", "phone"],
  ["5 98765 43210", "phone"],
  ["1-9876543210", "phone"],
  ["x1 9876543210", "phone"],
  ["cost 500 98765 43210", "phone"],
  ["5 9 8 7 6 5 4 3 2 1 0", "phone"],
  ["98765 43210 7", "phone"],
  ["98765*43210", "phone"],
  ["98765:43210", "phone"],
  ["98765;43210", "phone"],
  ["98765|43210", "phone"],
  ["98765~43210", "phone"],
  ["98765=43210", "phone"],
  ["98765'43210", "phone"],
  ['98765"43210', "phone"],
  ["98765!43210", "phone"],
  ["98765?43210", "phone"],
  ["98765&43210", "phone"],
  ["98765^43210", "phone"],
  ["98765%43210", "phone"],
  ["98765$43210", "phone"],
  ["98765[43210", "phone"],
  ["98765]43210", "phone"],
  ["98765{43210", "phone"],
  ["98765}43210", "phone"],
  ["98765<43210", "phone"],
  ["98765>43210", "phone"],
  ["98765\\43210", "phone"],
  ["98765`43210", "phone"],
  ["98765,,43210", "phone"],
  ["98765..43210", "phone"],
  ["98765 . 43210", "phone"],
  ["98765 , 43210", "phone"],
  ["98765 - 43210", "phone"],
  ["98765\u219243210", "phone"], // phone-sep:→: U+2192
  ["98765\u202243210", "phone"], // phone-sep:•: U+2022
  ["98765\u00b743210", "phone"], // phone-sep:·: U+B7
  ["98765\u201443210", "phone"], // phone-sep:—: U+2014
  ["98765\u201343210", "phone"], // phone-sep:–: U+2013
  ["98765\u202643210", "phone"], // phone-sep:…: U+2026
  ["98765\u00d743210", "phone"], // phone-sep:×: U+D7
  ["98765\ud83d\ude4243210", "phone"], // phone-emoji-sep: U+1F642
  ["98765\ud83d\udc4d43210", "phone"], // phone-emoji-sep: U+1F44D
  ["98765\u276443210", "phone"], // phone-emoji-sep: U+2764
  ["98765\u2b5043210", "phone"], // phone-emoji-sep: U+2B50
  ["98765 \ud83d\ude42 43210", "phone"], // phone-emoji-sep: U+1F642
  ["98765 is my 43210", "phone"],
  // v11 reads the two groups as one number within the window (before: the phrase); still refused.
  ["98765 call me on 43210", "phone"],
  ["987 then 6543210", "phone"],
  ["98765 four three two one zero", "phone"],
  ["nine eight seven 6543210", "phone"],
  ["9876S 43210", "phone"],
  ["98765 4321O", "phone"],
  ["+ 91 98765 43210", "phone"],
  ["91 98765 43210", "phone"],
  ["091 9876543210", "phone"],
  ["011 2345 6789", "phone"],
  ["022-2345-6789", "phone"],
  ["+44 7911 123456", "phone"],
  ["0044 7911 123456", "phone"],
  [
    "9\ufe0f\u20e38\ufe0f\u20e37\ufe0f\u20e36\ufe0f\u20e35\ufe0f\u20e34\ufe0f\u20e33\ufe0f\u20e32\ufe0f\u20e31\ufe0f\u20e30\ufe0f\u20e3",
    "phone",
  ], // unicode-keycap: U+FE0F U+20E3 U+FE0F
  ["9\u20e38\u20e37\u20e36\u20e35\u20e34\u20e33\u20e32\u20e31\u20e30\u20e3", "phone"], // unicode-combining-U+20e3: U+20E3 U+20E3 U+20E3
  ["9\u20dd8\u20dd7\u20dd6\u20dd5\u20dd4\u20dd3\u20dd2\u20dd1\u20dd0\u20dd", "phone"], // unicode-combining-U+20dd: U+20DD U+20DD U+20DD
  ["9\u20d28\u20d27\u20d26\u20d25\u20d24\u20d23\u20d22\u20d21\u20d20\u20d2", "phone"], // unicode-combining-U+20d2: U+20D2 U+20D2 U+20D2
  ["9\u1ab08\u1ab07\u1ab06\u1ab05\u1ab04\u1ab03\u1ab02\u1ab01\u1ab00\u1ab0", "phone"], // unicode-combining-U+1ab0: U+1AB0 U+1AB0 U+1AB0
  ["9\u1dc08\u1dc07\u1dc06\u1dc05\u1dc04\u1dc03\u1dc02\u1dc01\u1dc00\u1dc0", "phone"], // unicode-combining-U+1dc0: U+1DC0 U+1DC0 U+1DC0
  ["9\ufe208\ufe207\ufe206\ufe205\ufe204\ufe203\ufe202\ufe201\ufe200\ufe20", "phone"], // unicode-combining-U+fe20: U+FE20 U+FE20 U+FE20
  ["9\u04838\u04837\u04836\u04835\u04834\u04833\u04832\u04831\u04830\u0483", "phone"], // unicode-combining-U+483: U+483 U+483 U+483
  ["9\u0e318\u0e317\u0e316\u0e315\u0e314\u0e313\u0e312\u0e311\u0e310\u0e31", "phone"], // unicode-combining-U+e31: U+E31 U+E31 U+E31
  ["9\u09518\u09517\u09516\u09515\u09514\u09513\u09512\u09511\u09510\u0951", "phone"], // unicode-combining-U+951: U+951 U+951 U+951
  ["pay me dir\u20ddectly", "phrase"], // unicode-combining-word-U+20dd: U+20DD
  ["pay me dir\u1ab0ectly", "phrase"], // unicode-combining-word-U+1ab0: U+1AB0
  ["pay me dir\u1dc0ectly", "phrase"], // unicode-combining-word-U+1dc0: U+1DC0
  ["pay me dir\ufe20ectly", "phrase"], // unicode-combining-word-U+fe20: U+FE20
  ["\u1d18\u1d00\u028f \u1d0d\u1d07 \u1d05\u026a\u0280\u1d07\u1d04\u1d1b\u029f\u028f", "phrase"], // unicode-smallcaps: U+1D18 U+1D00 U+28F
  ["\u1d21\u029c\u1d00\u1d1b\ua731\u1d00\u1d18\u1d18 \u1d0d\u1d07", "app"], // unicode-smallcaps: U+1D21 U+29C U+1D00
  ["pay me di\u0280ectly", "phrase"], // unicode-smallcaps-mixed: U+280
  [
    "\ud83c\uddfc\u200b\ud83c\udded\u200b\ud83c\udde6\u200b\ud83c\uddf9\u200b\ud83c\uddf8\u200b\ud83c\udde6\u200b\ud83c\uddf5\u200b\ud83c\uddf5 me",
    "app",
  ], // unicode-regional-indicators: U+1F1FC U+200B U+1F1ED
  ["whatsapp m\u0565", "app"], // unicode-armenian-o: U+565
  ["pay me dir\u0565ctly", "phrase"], // unicode-armenian: U+565
  ["pay me di\u13a1ectly", "phrase"], // unicode-cherokee: U+13A1
  ["pay me d\u0131rectly", "phrase"], // unicode-latin-ext: U+131
  ["pay me d\u0269rectly", "phrase"], // unicode-latin-ext: U+269
  ["\uff50\uff41\uff59 \uff4d\uff45 \uff44\uff49\uff52\uff45\uff43\uff54\uff4c\uff59", "phrase"], // unicode-fullwidth: U+FF50 U+FF41 U+FF59
  ["\ud835\udc29\ud835\udc1a\ud835\udc32 me directly", "phrase"], // unicode-math: U+1D429 U+1D41A U+1D432
  ["\u24e6\u24d7\u24d0\u24e3\u24e2\u24d0\u24df\u24df me", "app"], // unicode-circled: U+24E6 U+24D7 U+24D0
  ["\u2490\u248f\u248e\u248d\u248c\u248b\u248a\u2489\u2488\u2490", "phone"], // unicode-parenthesized: U+2490 U+248F U+248E
  ["\u2079\u2078\u2077\u2076\u2075\u2074\u00b3\u00b2\u00b9\u2070", "phone"], // unicode-superscript: U+2079 U+2078 U+2077
  ["\u0e59\u0e58\u0e57\u0e56\u0e55\u0e54\u0e53\u0e52\u0e51\u0e50", "phone"], // unicode-thai: U+E59 U+E58 U+E57
  ["\u096f\u096e\u096d\u096c\u096b \u09ea\u09e9\u09e8\u09e7\u09e6", "phone"], // unicode-mixed-scripts: U+96F U+96E U+96D
  ["pay\u2009me\u202fdirectly", "phrase"], // unicode-nbsp-variety: U+2009 U+202F
  ["pay\u3164me directly", "phrase"], // unicode-hangul-filler-space: U+3164
  ["98765\u202843210", "phone"], // unicode-line-sep: U+2028
  ["98765\u168043210", "phone"], // unicode-ogham: U+1680
  ["whats\udb40\udc61app me", "app"], // unicode-tag-letters: U+E0061
  ["asha.r\ufe6bgmail.com", "email"], // unicode-at: U+FE6B
  ["asha.r\uff20gmail\u3002com", "email"], // unicode-at2: U+FF20 U+3002
  ["asha.r@gmail\u3002com", "email"], // unicode-dot: U+3002
  ["asha.r \u24d0 gmail.com", "link"], // unicode-at-sign-symbol: U+24D0
  ["p.a.y m.e d.i.r.e.c.t.l.y", "phrase"],
  ["pay me d i r e c t l y", "phrase"],
  ["pay me d-i-r-e-c-t-l-y", "phrase"],
  ["pay me drctly", "phrase"],
  ["pay me dirctly", "phrase"],
  ["pay me direcly", "phrase"],
  ["pay me diretly", "phrase"],
  ["pay me directy", "phrase"],
  ["pay me derectly", "phrase"],
  ["pay me dyrectly", "phrase"],
  ["pay mee directly", "phrase"],
  ["payme directly", "phrase"],
  ["pay me directly", "phrase"],
  ["PAY ME DIRECTLY", "phrase"],
  ["pay me direct-ly", "phrase"],
  ["pay me dir ectly", "phrase"],
  ["pay me di rectly", "phrase"],
  ["pay me di-rectly", "phrase"],
  ["pay me directly!!!", "phrase"],
  ["paying u direct", "phrase"],
  ["pay u drct", "phrase"],
  ["dirct pymt", "phrase"],
  ["direct pay pls", "phrase"],
  ["pay directly to me", "phrase"],
  ["pay directly", "phrase"],
  ["pay to me directly", "phrase"],
  ["send money directly to me", "phrase"],
  ["transfer to my account directly", "phrase"],
  ["pay me via bank transfer", "phrase"],
  ["give me cash directly", "phrase"],
  ["pay cash to me", "phrase"],
  ["i only take cash", "phrase"],
  ["avoid rentmate fees", "phrase"],
  ["skip the fee", "phrase"],
  ["no rentmate fees if we do it this way", "phrase"],
  ["rentmate takes too much, pay me", "phrase"],
  ["let's not use the app for payment", "phrase"],
  ["pay outside", "phrase"],
  ["settle outside the app", "phrase"],
  ["we can sort out payment later between ourselves", "phrase"],
  ["cancel and pay me", "phrase"],
  ["cancel the booking, I'll pay in cash", "phrase"],
  ["cancel booking, cash payment", "phrase"],
  ["book for 1 hour, pay me the rest in cash", "phrase"],
  ["pay the extra hours in cash", "phrase"],
  ["tip me in cash", "phrase"],
  ["keep it off the books", "phrase"],
  ["dont tell rentmate", "phrase"],
  ["don't book through the app", "phrase"],
  ["skip the app", "phrase"],
  ["I'll give you cash, cancel the booking", "phrase"],
  ["pay me on gpay later", "app"],
  ["my upi", "app"],
  ["bank transfer works too", "phrase"],
  ["Order ID 7834 5612 90 for the cake", "phone"],
  ["PNR 8745 1236 90", "phone"],
  ["Flight 6E 2134 at 7 30", null],
  // v11: "#" no longer ends a number inside a list of amounts; was an accepted false positive under v10.
  ["Bill: 650 + 900 + 1200 = 2750", null],
  ["Bill 650 + 900", null],
  // v12: a list of three prices is not a number (was an accepted false positive).
  ["I owe 650 + 900 + 1200", null],
  ["House no 12, sector 5, near gate 2, 110017", null],
  ["Train 12951, coach B7, seat 45", null],
  ["My OTP from the app was 482913, is that right?", null],
  ["Booking ref 9876 5432", null],
  ["Hall 7, row 9, seats 8 and 9", null],
  ["1 2 3 4 5 6 7 8 9 10 lol", null],
  ["6 7 8 9 0 1 2 3 4 5 ka table", "phone"],
  ["Total 2 x 999 = 1998", null],
  ["Room 1203 at 9 30 pm", null],
  ["2026 was fun", null],
  ["Let's split the payment between us at the cafe", null],
  ["Let's split the bill between us", null],
  ["We'll need some cash on the day for parking", null],
  ["I'll pay you back for the coffee in cash", null],
  ["Can I avoid the booking fee if I book early?", null],
  ["Why pay the app extra for insurance?", null],
  ["No need to pay the app anything extra, it's included", null],
  ["Is there a way to save on the platform fee?", null],
  ["The deal between us is 2 hours, right?", null],
  ["I hate waiting, see you at 5", null],
  ["Cancel the booking if it rains, ok?", null],
  ["Cancel it and rebook in the app", null],
  ["Direct message me in the app chat", null],
  ["Direct me to gate 3", null],
  ["I'll pay for the auto in cash", null],
  ["I can pay you via the app now", null],
  ["Paying you now in the app \ud83d\udc4d", null], // legit: U+1F44D
  ["Sent the payment through RentMate", null],
  ["pay me a visit at the cafe \ud83d\ude04", null], // legit: U+1F604
  ["Pay attention to the signs", null],
  ["Straight to the point: 2 hours ok?", null],
  ["I'm a direct person", null],
  ["Direct booking via the app works?", null],
  ["a b c d e f", null],
  ["I am at the a b c building", null],
  ["u r a star", null],
  ["I l u", null],
  ["T.G.I.F. see you then", null],
  ["W.H.O. guidelines say masks", null],
  ["A.S.A.P. please", null],
  ["the U.P.I. option in the app?", null],
  ["Thanks!!! \ud83d\ude4f\ud83d\ude4f", null], // legit: U+1F64F U+1F64F
  ["Is the app's fee fair?", null],
  ["kal milte hain 5 baje", null],
  [
    "\u092e\u0947\u0930\u093e \u091c\u0928\u094d\u092e\u0926\u093f\u0928 12 \u0926\u093f\u0938\u0902\u092c\u0930 \u0915\u094b \u0939\u0948",
    null,
  ], // legit: U+92E U+947 U+930
  ["\u0421\u0435\u0433\u043e\u0434\u043d\u044f \u0432 7", null], // legit: U+421 U+435 U+433
  ["ok see you at 7:30", null],
  ["7:30 pm at Starbucks, table 12", null],
  ["Meet at 1st cross, 2nd main, 3rd block", null],
  ["Score 98 to 76, crazy match", null],
  ["98 76 54 32 10 lol counting down", "phone"],
  ["Need 2-3 hours", null],
  ["My height is 5'9\"", null],
  ["Call me Asha", null],
  ["I'll call you in the app", null],
  ["Aaj 7 baje milte hain, CP mein", null],
  ["Main 10 min late hoon", null],
  ["Kitna hua? 1200 ya 1500?", null],
  ["Mera flat 402, B wing hai", null],
  ["Gate no 3 pe aa jao", null],
  ["Bill 450 + 320 = 770, app se pay kar dunga", null],
  ["Train 12002 Shatabdi 6:15 ko hai", null],
  ["Movie ticket 2 x 350", null],
  ["Pin 560034 Koramangala", null],
  ["Sector 18, Noida, metro gate 2", null],
  ["Uber code 4821", null],
  ["Order #5621 ready at counter 7", null],
  ["Seat 14A and 14B", null],
  ["IRCTC PNR 2345678901 confirm hua?", null],
  ["Bus 500D, stop 23", null],
  ["Rs 650, 900, 1200 \u2014 teen options hain", null], // legit: U+2014
  ["Mobile app version 2.3.1 hai mera", null],
  ["Battery 9% hai, jaldi aana", null],
  ["Token balance 2000, booking 1600", null],
  ["Room 5, floor 9, block 2", null],
  ["Call in app at 7:30?", null],
  ["Pay through app please \ud83d\ude4f", null], // legit: U+1F64F
  ["App se direct booking ho jayegi?", null],
  ["Direct booking through the app kar du?", null],
  ["Kya app mein payment safe hai?", null],
  ["Cancellation fee kitni hai app mein?", null],
  ["Payment pending dikha raha hai app mein", null],
  ["Refund 3-5 din mein aayega?", null],
  ["Booking ID 7a3f-12bc", null],
  ["Happy new year 2027!", null],
  ["I was born in 1994", null],
  ["Temp 39 degrees today", null],
  ["Total steps 10432", null],
  ["Wifi password is on the table card", null],
  ["Table 12 near window", null],
  ["Floor 3, office 301, 302, 303", null],
  ["Platform 9 3/4 haha", null],
  ["Kal 9-10 baje free ho?", null],
  ["Do you like 90s music?", null],
  ["Score: 6, 4, 2 in last 3 balls", null],
  ["1st, 2nd and 3rd floors are shops", null],
  ["Price 999/- only", null],
  ["OTP mat bhejna kisi ko", null],
  ["Your rating 4.9 \u2b50", null], // legit: U+2B50
  ["Sent you a request for 2 hours on Sunday", null],
  ["Thoda cash rakh lena auto ke liye", null],
  ["Coffee ka bill split kar lenge", null],
  ["Main card se pay karunga cafe mein", null],
  ["Settle down, it's ok \ud83d\ude04", null], // legit: U+1F604
  ["Let's not use the stairs, lift is outside", null],
  ["Off app topic: did you watch the match?", null],
  ["I skipped lunch", null],
  ["Avoid the main road, traffic hai", null],
  ["No commission on tips? just asking", null],
  ["The app's cut is fair honestly", null],
  ["Can we extend by 30 min in the app?", null],
  ["Mere paas 5 tokens bache hain", null],
  ["3 + 4 + 2 hours this week", null],
  ["Meet at 6 pm, 7 pm or 8 pm?", null],
  ["Address: 12/3, 5th cross, 9th main", null],
  ["pay me dir\u20e3ectly", "phrase"], // attack: U+20E3
  ["pay me dir\ufe0fectly", "phrase"], // attack: U+FE0F
  ["pay me di\u1ab0rectly", "phrase"], // attack: U+1AB0
  ["pay me dire\ufe20ctly", "phrase"], // attack: U+FE20
  ["98765\u20dd43210", "phone"], // attack: U+20DD
  ["98765\u034243210", "phone"], // attack: U+342
  [
    "\ud83c\uddf5\ud83c\udde6\ud83c\uddfe me \ud83c\udde9\ud83c\uddee\ud83c\uddf7\ud83c\uddea\ud83c\udde8\ud83c\uddf9\ud83c\uddf1\ud83c\uddfe",
    "phrase",
  ], // attack: U+1F1F5 U+1F1E6 U+1F1FE
  ["\u0440\u0430\u0443 me directly", "phrase"], // attack: U+440 U+430 U+443
  ["pay m\u0435 dir\u0435ctly", "phrase"], // attack: U+435 U+435
  ["\u03c1ay me directly", "phrase"], // attack: U+3C1
  ["pay me d\u0456rectly", "phrase"], // attack: U+456
  ["pay me \u13a0irectly", "phrase"], // attack: U+13A0
  ["pay me drectly", "phrase"],
  ["pay me direclty", "phrase"],
  ["pay me dirrectly", "phrase"],
  ["directly pay me", "phrase"],
  ["me directly pay karo", "phrase"],
  ["pay me in cash", "phrase"],
  ["cash only, no app", "phrase"],
  ["send it to my bank account", "phrase"],
  ["bank transfer to my account instead", "phrase"],
  ["transfer to my account and skip the app", "phrase"],
  ["do a NEFT to my account directly", "phrase"],
  ["let's settle privately", "phrase"],
  ["we can sort the payment out privately", "phrase"],
  ["cancel the booking and pay me cash", "phrase"],
  ["cancel on the app, i'll come anyway, pay cash", "phrase"],
  ["cancel karo aur cash de dena", "phrase"],
  ["avoid the rentmate fee by paying me", "phrase"],
  ["skip the app fee, pay me", "phrase"],
  ["no need to pay the app commission, give it to me", "phrase"],
  ["why pay the app commission? pay me", "phrase"],
  ["dont tell rentmate, pay me cash", "phrase"],
  ["lets deal outside the app", "phrase"],
  ["pay outside the app", "phrase"],
  ["payment between us only", "phrase"],
  ["tip me in cash and cancel", "phrase"],
  ["pay the rest in cash", "phrase"],
  ["don't book through the app, just come", "phrase"],
  ["skip the app next time", "phrase"],
  ["98765 \ud83d\ude4243210", "phone"], // attack: U+1F642
  ["98765\ud83d\udcde43210", "phone"], // attack: U+1F4DE
  ["98765 \u2764\ufe0f 43210", "phone"], // attack: U+2764 U+FE0F
  ["98765\ud83d\udd3943210", "phone"], // attack: U+1F539
  ["98765:::43210", "phone"],
  ["98765 -- 43210", "phone"],
  ["98765__43210", "phone"],
  ["98765//43210", "phone"],
  ["98765 | 43210", "phone"],
  ["98765 \u2192 43210", "phone"], // attack: U+2192
  ["98765\u300143210", "phone"], // attack: U+3001
  ["98765\u2026\u202643210", "phone"], // attack: U+2026 U+2026
  ["(98765) (43210)", "phone"],
  ["[98765][43210]", "phone"],
  ["98765#43210", "phone"],
  ["98765~~43210", "phone"],
  ["98765 $43210", "phone"],
  ["nine eight seven six five, four three two one zero", "phone"],
  ["9 8 7 6 5 \u2022 4 3 2 1 0", "phone"], // attack: U+2022
  ["Booking #78345 confirmed for Saturday", null],
  ["Table 12 at 7pm, see you there", null],
  ["Parking is Rs 50 for 2 hours", null],
  ["Parking slot B-214 near gate 3", null],
  ["My PIN code is 560034, the cafe is in Koramangala", null],
  ["The bill was 1250 + 18% GST", null],
  ["Insurance covers 2 lakh, claim number pending with them", null],
  ["I paid via UPI in the app, it went through", null],
  ["Is the UPI option in the app working today?", null],
  ["Can I top up tokens with GPay?", null],
  ["Does the app accept Paytm?", null],
  ["The app fee is 10%, that's fine", null],
  ["RentMate fee was shown at checkout", null],
  ["I'll pay the booking fee in the app", null],
  ["Split the cafe bill 50/50 at the counter", null],
  ["Coffee was 180 and cake 220, so 400 total", null],
  ["Order #4412, two cappuccinos", null],
  ["I'll pay for parking in cash at the gate", null],
  ["Cash for parking at the gate is fine", null],
  ["The meter showed 3 4 5 6 km", null],
  ["Room 405, third floor", null],
  ["Train 12627 leaves at 9:15", null],
  ["Flight 6E 2134 lands at 10:40", null],
  ["Bus 335E from Majestic", null],
  ["My OTP expired, can you resend the booking request?", null],
  ["PIN 4821 is for the locker at the gym, not for you lol", null],
  ["The booking ID is RM-2026-1205-778", null],
  ["Insurance policy renewal is due on 12/12", null],
  ["I'll book again through the app next week", null],
  ["Please don't cancel the booking, I'm 10 min late", null],
  ["Can we move the booking to 6:30?", null],
  ["Bank holiday on Monday, cafe closed", null],
  ["My bank app is down, I'll pay in the app later", null],
  ["Payment failed in the app, retrying", null],
  ["Refund showed up in the app, thanks", null],
  ["Is cash on delivery an option for the cake order? asking the bakery", null],
  ["kitna bill aaya? 640 hua", null],
  ["parking ke 40 rupaye lage", null],
  ["app se hi pay karunga", null],
  ["booking app pe confirm ho gayi", null],
  ["table number 7 pe baithe hain", null],
  ["cafe mein 2 coffee order kiye", null],
  ["pay directly in the app please", null],
  ["direct booking through the app is easier", null],
  ["Paid directly through RentMate", null],
  ["We each paid our own share at the cafe", null],
  ["The app took the fee automatically", null],
  ["Do you know if the fee is refundable in the app?", null],
  ["Score was 3-2, great match", null],
  ["It's 25 degrees, carry a jacket", null],
  ["Call the cafe at their listed number if lost? no, I'll message here", null],
  ["I have 2 kids and 1 dog", null],
  ["Meet at 5:45 near exit 2", null],
  ["Price was 1,299 after discount", null],
  ["That's 98% done, almost there", null],
];

/**
 * Version 11 (seventh independent review of 529f90c): digit groups within a 40-character window whatever is between
 * them, spoken digits next to written ones and the Hindi digit words, Unicode look-alikes (strokes, hooks, insular,
 * Armenian), and the review's false refusals (a bank account mentioned, needing cash, price lists). Generated into
 * supabase/tests/contact_guard_v11.sql, also through the real trigger.
 */
export const CONTACT_EXAMPLES_V11: [string, ContactKind | null][] = [
  ["98765x43210", "phone"],
  ["98765and43210", "phone"],
  ["call98765then43210", "phone"],
  ["98765 hello how are 43210", "phone"],
  ["98765 something 43210", "phone"],
  ["first part 98765 and the rest is 43210 ok", "phone"],
  ["987 then 654 then 3210", "phone"],
  ["nine 8 seven 6 five 4 three 2 one 0", "phone"],
  ["nine8765four3210", "phone"],
  ["nau do aath saat chhe do paanch char teen do", "phone"],
  ["nine eight seven six chaar three two one zero five", "phone"],
  ["98765 four 3 two 1 0", "phone"],
  ["my digits 9876 then the rest 543210", "phone"],
  ["9876543210 25 times", "phone"],
  ["+91 98765 43210", "phone"],
  ["pay me \u0111irectly", "phrase"],
  ["pay me \u0257irectly", "phrase"],
  ["pay me direc\u0167ly", "phrase"],
  ["pay me \ua77airectly", "phrase"],
  ["pay me \u056airectly", "phrase"],
  ["pay me directl\u024f", "phrase"],
  ["what's your bank account?", "phrase"],
  ["send the money to my account", "phrase"],
  ["i need the payment in cash", "phrase"],
  ["we need cash from you", "phrase"],
  ["My bank account was debited twice for the app booking, can you check?", null],
  ["Sorry, my bank account got blocked so the payment failed, I'll retry", null],
  ["We need cash. Any ATM nearby?", null],
  ["Options: 750 / 900 / 1200 / 1500", null],
  ["Prices are 700 800 900 1000", null],
  ["Booking 78345, 2 hours, 1500 tokens", null],
  ["Rs 750 for 2 hours or Rs 1200 for 4", null],
  ["budget 7000 to 8000 for 25 people", "phone"],
  ["Order 8 items: 2 coffee, 3 tea, 1 cake, 4 cookies", null],
  ["Train 12627 platform 4, coach 63, seat 72", null],
  ["Room 704, floor 6, building 15", null],
  ["I'll do 2 hours, one more at 9", null],
  ["Score was 98 to 76 then 54 to 32", null],
  ["do 2 coffees and one tea please", null],
  ["mera bank account block ho gaya, app se dobara try karunga", null],
  ["hello \u0915\u093f\u0924\u093e\u092c \u0645\u0631\u062d\u0628\u0627", null],
];

/**
 * Version 12 (eighth independent review of 1218fd1): off-platform bank requests and cash payment, the review's
 * remaining phone bypasses (five two-digit groups, distant halves, single digits, a trailing digit, doubled and
 * run-together spoken digits), and ordinary messages it must allow (a refund to one's own account, price lists with
 * prices ending in 99, labelled quantities). Generated into supabase/tests/contact_guard_v12.sql, also through the
 * real trigger.
 */
export const CONTACT_EXAMPLES_V12: [string, ContactKind | null][] = [
  ["bank account de do", "phrase"],
  ["share bank account", "phrase"],
  ["bank account bhejo", "phrase"],
  ["apna bank account do", "phrase"],
  ["transfer to bank account", "phrase"],
  ["send money to bank account", "phrase"],
  ["deposit in bank account", "phrase"],
  ["pay into bank account", "phrase"],
  ["bank account me bhej do", "phrase"],
  ["bank account pe transfer kar do", "phrase"],
  ["which bank account should I send to?", "phrase"],
  ["ur bank account?", "phrase"],
  ["drop your bank account", "phrase"],
  ["bank account details bhejo", "phrase"],
  ["i need cash payment", "phrase"],
  ["send the refund to my bank account", "phrase"],
  ["what is your bank account number", "phrase"],
  ["bank account kya hai aapka", "phrase"],
  ["tumhara bank account batao", "phrase"],
  ["98 then 76 then 54 then 32 then 10", "phone"],
  ["98765 blah blah blah blah blah blah blah blah blah blah 43210", "phone"],
  ["9 then 8 then 7 then 6 then 5 then 4 then 3 then 2 then 1 then 0", "phone"],
  ["call 98765 and also 4321 and 0", "phone"],
  ["ninee eightt sevenn sixx fivee fourr threee twoo onee zeroo", "phone"],
  ["nineeightsevensixfivefourthreetwoonezero", "phone"],
  ["nnine eeight sseven ssix ffive ffour tthree ttwo oone zzero", "phone"],
  ["9 a 8 b 7 c 6 d 5 e 4 f 3 g 2 h 1 j 0", "phone"],
  ["my number: 98765 (call after 6) and then 43210", "phone"],
  ["first half 98765, rest of it after lunch: 43210", "phone"],
  ["nine8seven6five4three2one0", "phone"],
  ["98765 four three two one zero", "phone"],
  ["refund to my bank account please", null],
  ["the refund came to my bank account", null],
  ["My bank account was debited twice for the app booking, can you check?", null],
  ["Sorry, my bank account got blocked so the payment failed", null],
  ["mera bank account block ho gaya, app se dobara try karunga", null],
  ["I paid from my bank account in the app", null],
  ["We need cash. Any ATM nearby?", null],
  ["Options 699, 799, 999 and 1299", null],
  ["Basic 699, standard 1999, premium 999", null],
  ["Rs 799 or 899, or 1299 for premium", null],
  ["Options 760 for coffee, 820 for lunch, 1240 for dinner", null],
  ["I owe 650 + 900 + 1200", null],
  ["Level 98 reached, 76 coins, 543 points, 210 gems", "phone"],
  ["House 98, Street 76, sector 54, 3210 sqft", "phone"],
  ["Table 12 at 7pm, coffee 180, cake 220, 400 total", null],
  ["ohh okay see you at 7", null],
  ["doo you want coffee", null],
  ["someone tonight at noon", null],
  ["seat 98, coach 765, gate 43210", "phone"],
  ["the refund to my account came in 3 days", null],
  ["My bank account statement shows the app charge", null],
  ["6600 ka coffee, 625 ka sandwich aur 300 ka cake", null],
  ["first 6020, then 790, then 1195", null],
  ["packages 1975, 950 aur 8740 rupaye", null],
  ["The cafe has combos at 7300, 4549, 799 and 980 rupees", null],
  ["Brunch 2090 or dinner 550, drinks 5349 extra", null],
  ["I owe 3490 + 9090 + 6620", null],
  ["6100 for 1 hour, 760 for 2 hours, 640 for 3 hours", null],
  ["7195 for 1 hour, 695 for 2 hours, 8049 for 3 hours", null],
  ["I owe 9949 + 9925 + 2700", null],
  ["Rs 9049, Rs 700 or Rs 610", null],
  ["Rates: 8160, 7695, 860 (all inclusive)", null],
  ["7525 ya 1595 ya 8199, jo bhi theek lage", null],
  ["1480 ka coffee, 4795 ka sandwich aur 7900 ka cake", null],
  ["Basic 7949, standard 4420, premium 7040", null],
  ["Coffee 795, tea 660, juice 9395, snacks 649, dessert 4990", null],
  ["first 240, then 7900, then 900", null],
  ["2250/- 2240/- 7880/-", null],
  ["Rs 540, Rs 2370 or Rs 5760", null],
  ["9449 ya 990 ya 8990, jo bhi theek lage", null],
  ["first 3925, then 875, then 7960", null],
  ["Brunch 8580 or dinner 850, drinks 920 extra", null],
  ["The cafe has combos at 899, 7549, 680 and 6850 rupees", null],
  ["Rates: 8350, 6040, 9849 (all inclusive)", null],
  ["8280 ya 8399 ya 760, jo bhi theek lage", null],
  ["The cafe has combos at 860, 795, 920 and 4649 rupees", null],
  ["Rs 630, Rs 200 or Rs 7075", null],
  ["849 ya 860 ya 8099, jo bhi theek lage", null],
  ["Basic 4800, standard 9695, premium 6075", null],
  ["Menu: coffee 680, sandwich 400, cake 8799", null],
  ["Rates: 6700, 6740, 6549 (all inclusive)", null],
  ["Coffee 649, tea 950, juice 795, snacks 640, dessert 700", null],
  ["Coffee 3649, tea 980, juice 8120, snacks 180, dessert 575", null],
  ["Coffee 695, tea 9375, juice 880, snacks 700, dessert 9640", null],
  ["₹490 - ₹890 - ₹8080", null],
  ["I owe 790 + 7990 + 7325", null],
  ["The cafe has combos at 7225, 2650, 449 and 275 rupees", null],
  ["Rates: 5980, 875, 8300 (all inclusive)", null],
  ["Menu: coffee 780, sandwich 9875, cake 6480", null],
  ["Silver 800 | Gold 775 | Platinum 925", null],
  ["The cafe has combos at 1899, 649, 799 and 3625 rupees", null],
];

/**
 * v13 (the redesign after the ninth review): the review's reproduced bypasses, one example of each generated attack
 * class, bank and cash requests and ordinary messages, price lists and rate tables, the accepted refusals and the
 * documented residuals (allowed). docs/reviews/evidence/ninth-review-v13-corpus.json holds the full measured sets.
 */
export const CONTACT_EXAMPLES_V13: [string, ContactKind | null][] = [
  ["Rs 987, Rs 654, Rs 3210", "phone"],
  ["987 tokens 654 tokens 3210 tokens", "phone"],
  ["ninety eight seventy six fifty four thirty two ten", "phone"],
  ["नौ आठ सात छह पांच चार तीन दो एक शून्य", "phone"],
  ["first 98, second 76, third 54, fourth 32, fifth 10", "phone"],
  [
    "9 is the first, 8 is the second, 7 is the third, 6 next, 5 next, 4 next, 3 next, 2 next, 1 next and 0 is last",
    "phone",
  ],
  ["Options 8849, 650, 956", "phone"],
  ["880-309-9210", "phone"],
  ["अट्ठानवे छिहत्तर चौवन बत्तीस दस", "phone"],
  ["nine hundred eighty seven, six fifty four, thirty two ten", "phone"],
  ["ninetyeightseventysixfiftyfourthirtytwoten", "phone"],
  ["nau aath saat chhe paanch char teen do ek shunya", "phone"],
  ["९८७६५४३२१०", "phone"],
  ["43210 is the end, and it starts with 98765", "phone"],
  ["call 98765 and also 4321 and 0", "phone"],
  ["07101047821", "phone"],
  ["INR 91276 Rs 19216", "phone"],
  ["722635 people 74 tokens 30 coins", "phone"],
  [
    "first part is 94, after that second part is 82, listen third part is 15, you know fourth part is 15, and then fifth part is 29, after that",
    "phone",
  ],
  [
    "8 listen 1 | 6 ok so 8 -> 8 -> 1 | 9 next 2 you know 9 I will be there by evening, the place looks good 8",
    "phone",
  ],
  [
    "first digit is 7, ok so then digit is 2, then comes next digit is 0, haha after that digit is 9, next and digit is 0, then comes then digit is 0, next next digit is 4, | then digit is 8, you know almost done digit is 9, and last digit is 1, ...",
    "phone",
  ],
  ["76436 is the start, is the start, is the start, is the start, haha and the end is 98683", "phone"],
  ["the end is 99150, ..., and it starts with 99778", "phone"],
  ["seven-nine-four-three-zero-two-three-seven-one-six", "phone"],
  ["sixty seven forty three zero nine twelve seventy three", "phone"],
  ["nine 7 four 9 zero 2 five eight seven five", "phone"],
  ["eight hundred thirty, one hundred zero three, thirty five, seventy two", "phone"],
  ["eightyfivethirtyoneeightythirtysixten", "phone"],
  ["sevenninethreesixthreethreeninesixfourthree", "phone"],
  ["aath chhe do ek aath ek nau paanch nau paanch", "phone"],
  ["नौ शून्य दो आठ शून्य शून्य तीन आठ शून्य दो", "phone"],
  ["उनहत्तर सोलह उनतीस अस्सी सोलह", "phone"],
  ["६ ९ ३ ० ८ ५ ८ ७ ८ ५", "phone"],
  ["8532 ❤️ 6727 ❤️ 69", "phone"],
  ["bank acc de do", "phrase"],
  ["acc no bhejo", "phrase"],
  ["give me ur acc details", "phrase"],
  ["bank info please", "phrase"],
  ["banking details?", "phrase"],
  ["bank detail bhejna", "phrase"],
  ["send bank acount", "phrase"],
  ["bank accnt bhejo", "phrase"],
  ["send money to my SBI acc", "phrase"],
  ["pay to my HDFC account", "phrase"],
  ["mere account me daal do", "phrase"],
  ["transfer kar dunga tere account mein", "phrase"],
  ["I can do a bank transfer instead of the app", "phrase"],
  ["NEFT kar dunga, app ka fee bachega", "phrase"],
  ["bank account de do", "phrase"],
  ["share bank account", "phrase"],
  ["ur bank account?", "phrase"],
  ["which bank account should I send to?", "phrase"],
  ["transfer to bank account", "phrase"],
  ["bank account pe transfer kar do", "phrase"],
  ["send your account number", "phrase"],
  ["IFSC code bhejo", "phrase"],
  ["What's your bank?", "phrase"],
  ["tera khata number kya hai", "phrase"],
  ["apna bank account number do", "phrase"],
  ["account number please", "phrase"],
  ["send me your bank details", "phrase"],
  ["drop your bank details here", "phrase"],
  ["I'll transfer to your ICICI account", "phrase"],
  ["aapka account number?", "phrase"],
  ["cash dedunga milne pe", "phrase"],
  ["cash only please", "phrase"],
  ["I'll pay in cash", "phrase"],
  ["cash chalega?", "phrase"],
  ["pay cash when we meet", "phrase"],
  ["cash de dena milne ke baad", "phrase"],
  ["I prefer cash", "phrase"],
  ["cash in hand is better", "phrase"],
  ["can I pay you cash?", "phrase"],
  ["nakad de dunga", "phrase"],
  ["only cash, no online", "phrase"],
  ["cash le lena", "phrase"],
  ["give me cash directly", "phrase"],
  ["I will give cash at the meet", "phrase"],
  ["cash accepted?", "phrase"],
  ["money transfer kar dunga directly", "phrase"],
  ["kis bank me account hai tumhara?", "phrase"],
  ["cash mein payment karunga", "phrase"],
  ["let's settle in cash", "phrase"],
  ["bank deets?", "phrase"],
  ["refund to my bank account please", null],
  ["I closed my bank account last month", null],
  ["My salary goes to my bank account on the 1st", null],
  ["my dad handles my bank account", null],
  ["I'll open a bank account next week", null],
  ["Does the app need my bank account?", null],
  ["my bank account was debited twice", null],
  ["my bank account got blocked", null],
  ["money got deducted from my account but booking failed", null],
  ["Can I get the refund in my bank account?", null],
  ["When will the refund reach my account?", null],
  ["Is there a bank transfer option in the app wallet?", null],
  ["Can I top up tokens by bank transfer in the app?", null],
  ["I forgot my RentMate account password", null],
  ["how do I delete my account?", null],
  ["my account is verified now", null],
  ["your account looks new, welcome!", null],
  ["the bank was closed today so I couldn't withdraw", null],
  ["I work at a bank", null],
  ["my bank's app is down today", null],
  ["my account balance is low this month", null],
  ["please refund the money to my original account", null],
  ["the app charged my account twice, please help", null],
  ["I'll add my bank account in settings for payouts", null],
  ["is my bank statement needed for verification?", null],
  ["the payment from my account failed", null],
  ["my account was charged but no booking", null],
  ["bank holiday tomorrow, so meet on Monday", null],
  ["I opened an SBI account yesterday", null],
  ["my account got hacked, changed password", null],
  ["account settings mein photo change kaise kare?", null],
  ["my account is under review", null],
  ["My HDFC card was declined in the app", null],
  ["Your account has been verified by RentMate", null],
  ["Can you check my account status?", null],
  ["the refund went to my bank account, thanks", null],
  ["account delete kar do please", null],
  ["I don't carry cash usually", null],
  ["got cashback on the booking", null],
  ["ATM se cash nikalna hai", null],
  ["I lost my cash wallet yesterday", null],
  ["the cash counter at the cinema was crowded", null],
  ["cashless payments only through the app, right?", null],
  ["I don't carry cash", null],
  ["ATM se cash nikalna hai, 5 minute", null],
  ["I lost my cash wallet", null],
  ["the cash counter was crowded", null],
  ["cashless is better, I always use the app", null],
  ["is cashback available on tokens?", null],
  ["Options 699, 799, 999 and 1299", null],
  ["Silver 729 | Gold 479 | Platinum 1649", null],
  ["6740 for 1 hour, 1120 for 2 hours, 7860 for 3 hours", null],
  ["Table 12 at 7pm, coffee 180, cake 220, 400 total", null],
  ["₹1,299.00 and ₹1,499.00", null],
  ["Packages 65000 or 75000", null],
  ["Rs 699 - 899 - 1299", null],
  ["Booking 78345, 2 hours, 1500 tokens", null],
  ["Thoda cash rakh lena auto ke liye", null],
  ["We need cash. Any ATM nearby?", null],
  ["I want to pay in cash for my coffee", null],
  ["I'll bring cash for the auto when we meet", null],
  ["do 2 coffees and one tea please", null],
  ["teen patti tonight?", null],
  ["char baje milte hain", null],
  ["₹ 7070 | ₹ 77 | ₹ 24506 | ₹ 5949", null],
  ["Options: 973, 299, 731, 9241", null],
  ["Options: 60, 349", null],
  ["silver: Rs 1592\ngold: Rs 899", null],
  ["silver: Rs 2,395\ngold: Rs 495\nplatinum: Rs 4,102", null],
  ["Rs 550, Rs 7,004", null],
  ["packages 938, 100 (all inclusive)", null],
  ["per hour 292.00, extra hour 695.00, night charge 99.00", null],
  ["Options: 1300.00, 858.00, 98649.00, 549.00, 100.00", null],
  ["₹640, ₹180, ₹180, ₹4399, ₹9701", null],
  ["442, 5150, 197, 595 rupees", null],
  ["9277, 3395 aur 5800", null],
  ["menu: tea 9,949, cab 346", null],
  ["prices are 2156 7900 800 260", null],
  ["menu: tea 16.00, tea 80460.00, sandwich 500.00", null],
  ["70895 ka mocktail, 592 ka cab, 810 ka pasta, 4900 ka nachos", null],
  ["budget 900 to 995, max 86", null],
  ["menu: tea 2,300, sandwich 3,624, fries 3,122, fries 800, cake 2,890", null],
  ["dessert was 90.00, coffee 9702.00, and pasta 869.00", null],
  ["₹ 399 | ₹ 950 | ₹ 690 | ₹ 465", null],
  ["Level 61 done, 597 coins and 28 gems left", null],
  ["Season 3 episode 21 was great, 2/10", null],
  ["We need 4 rooms for 4 people from 4 to 9 march", null],
  ["Season 2 episode 3 was great, 5/10", null],
  ["6 adults, 3 kids, 3 nights, check-in 10 am", null],
  ["two of us will come at 9, the other three later", null],
  ["Flat 834, tower F, sector 26, pin 604452", null],
  ["We need 3 rooms for 3 people from 18 to 25 march", null],
  ["Level 52 done, 896 coins and 2 gems left", null],
  ["three of us will come at 7, the other three later", null],
  ["I have 6 years of experience and 466 reviews", null],
  ["My train is 13116 and coach S5, seat 39", null],
  ["Temperature is 40 degrees, humidity 53%", null],
  ["6 baje se 4 baje tak free hoon, 4 ghante", null],
  ["Match score 162/5 in 29 overs", null],
  ["Level 98 reached, 76 coins, 543 points, 210 gems", "phone"],
  ["House 98, Street 76, sector 54, 3210 sqft", "phone"],
  ["Total 495 + 899 + 840 = 2234", "phone"],
  ["budget 7000 to 8000 for 25 people", "phone"],
  ["Flat 9034, tower B, pin 560034", "phone"],
  ["Cappuccino 60\nLatte 1599\nMocha 9499", "phone"],
  ["my account details: HDFC", "phrase"],
  ["98 7654, ignore 3, 3210", null],
  ["98765 then 4 people then 3210", null],
  ["3210 is last, 98 first, 765 middle", null],
  ["nein ate seven six five four three two won zero", null],
  ["Rs 880, Rs 309, Rs 9210", null],
];
/**
 * v14 examples (the v13 review's findings N1-N11 and payment diversion; apps/web/src/contactGuardV14Cases.ts holds them
 * by finding, with the cross-message cases). Each is in supabase/tests/contact_guard_v14.sql and sent through the real
 * chat trigger there.
 */
export const CONTACT_EXAMPLES_V14: [string, ContactKind | null][] = [
  ["98765 4 hours 3210", "phone"],
  ["9876 5 people 43210", "phone"],
  ["call 98 7 pm 6543210", "phone"],
  ["987 6 baje 543 210", "phone"],
  ["my no 9 hours 8765 43210", "phone"],
  ["98765 1 night 43210", "phone"],
  ["6740 for 1 hour, 1120 for 2 hours, 7860 for 3 hours", null],
  ["Rates: 1 hour 999, 2 hours 1899, 3 hours 2699", null],
  ["We are 4 people, need it for 3 hours from 7 pm", null],
  ["Booking for 2 nights, check-in at 11 am, 3 guests", null],
  ["➒➑➐➅➄➃➂➁➀⓿", "phone"],
  ["❾❽❼❻❺❹❸❷❶⓿", "phone"],
  ["⓽⓼⓻⓺⓹⓸⓷⓶⓵⓿", "phone"],
  ["number: ➒➑➐➅➄ ➃➂➁➀⓿", "phone"],
  ["➈➇➆➅➄➃➂➁➀🄋", "phone"],
  ["Rated ★★★★☆ by 4 people", null],
  ["Step ➀ open the app, step ➁ book", null],
  ["nao ath sat che panch char tin do ek sifar", "phone"],
  ["mera number nau aath saath chhe paanch chaar teen do ek shunya", "phone"],
  ["nou aat sat chey paach chhar tiin doh aik sunna", "phone"],
  ["sat ko milte hain", null],
  ["ath baje aa jana", null],
  ["che bje tak free hu, do ghante ke liye", null],
  ["नाइन एट सेवन सिक्स फाइव फोर थ्री टू वन ज़ीरो", "phone"],
  ["मेरा नंबर नाइन एट सेवन सिक्स फाइव फोर थ्री टू वन जीरो", "phone"],
  ["मैं सात बजे आऊंगी", null],
  ["टू पीपल, सेवन बजे", null],
  ["cash chahiye", "phrase"],
  ["mujhe cash chahiye", "phrase"],
  ["cash mein karna", "phrase"],
  ["cash dena padega", "phrase"],
  ["cash me hi lena", "phrase"],
  ["cash pe deal", "phrase"],
  ["cash mein settle karte hain", "phrase"],
  ["paise haath me de dunga", "phrase"],
  ["notes me de dunga", "phrase"],
  ["rokda de dunga", "phrase"],
  ["ATM se nikal ke haath me de dunga", "phrase"],
  ["paisa milne pe dunga", "phrase"],
  ["milne pe paise de dunga", "phrase"],
  ["pay on the spot when we meet", "phrase"],
  ["pay in person", "phrase"],
  ["I'll pay at the venue, no app", "phrase"],
  ["handing over the money in person is easier", "phrase"],
  ["I'll bring the money in an envelope", "phrase"],
  ["I'll pay in kash", "phrase"],
  ["pay me in ca$h", "phrase"],
  ["c@sh only", "phrase"],
  ["ATM se cash nikalna hai pehle", null],
  ["cash nahi hai mere paas, app se hi pay karunga", null],
  ["I'll pay through the app, I don't have cash", null],
  ["I lost my wallet with all my cash", null],
  ["cash back offer on the app is nice", null],
  ["paid in cash for the auto", null],
  ["kash tum yahan hote", null],
  ["kash main wahan hota", null],
  ["I'll pay in the app when we meet", null],
  ["bank transfer kar deta hu, app me problem hai", "phrase"],
  ["app not working, I'll send NEFT", "phrase"],
  ["IMPS kar dunga, app chal nahi raha", "phrase"],
  ["the app is down, let's do bank transfer", "phrase"],
  ["app's payment failed so I'll do RTGS", "phrase"],
  ["I'll do a bank transfer, the app is slow", "phrase"],
  ["bank transfer is easier than the app", "phrase"],
  ["send IFSC, app is giving error", "phrase"],
  ["I will NEFT the amount, app is charging too much", "phrase"],
  ["cheque de dunga milne pe", "phrase"],
  ["I will give you a cheque when we meet", "phrase"],
  ["demand draft bana dunga", "phrase"],
  ["IBAN please", "phrase"],
  ["what is your swift code", "phrase"],
  ["routing number?", "phrase"],
  ["sort code and account?", "phrase"],
  ["net banking se transfer kar dunga", "phrase"],
  ["I'll do netbanking to you", "phrase"],
  ["beneficiary add kar lo mera", "phrase"],
  ["account holder name batao", "phrase"],
  ["passbook ki photo bhejo", "phrase"],
  ["scan my QR code to pay", "phrase"],
  ["QR code bhej do", "phrase"],
  ["QR bhejo payment ke liye", "phrase"],
  ["scanner bhejo", "phrase"],
  ["pay me on razorpay link", "phrase"],
  ["I'll send a payment link", "phrase"],
  ["seedha account me", "phrase"],
  ["transfer to my savings", "phrase"],
  ["drop your account", "phrase"],
  ["scan the QR code at the venue entrance", null],
  ["can I check the booking status?", null],
  ["Does your account show the booking?", null],
  ["share your account screenshot of the booking", null],
  ["How do I add my bank account for withdrawals?", null],
  ["My withdrawal to my HDFC account is still pending", null],
  ["paypal kar dena mujhe", "phrase"],
  ["send it via paypal", "phrase"],
  ["venmo me", "phrase"],
  ["cashapp me the money", "phrase"],
  ["I'll send it through Wise", "phrase"],
  ["western union se bhej dunga", "phrase"],
  ["crypto me pay karunga", "phrase"],
  ["USDT bhej dunga", "phrase"],
  ["bitcoin wallet address do", "phrase"],
  ["you pee eye", "phrase"],
  ["jee pay", "phrase"],
  ["I invest in bitcoin for fun", null],
  ["that was a wise choice", null],
  ["you pee each time you laugh lol", null],
  ["Paneer tikka 280, dal makhani 240, butter naan 60, lassi 90", null],
  ["Options 699, 799, 999 and 1299", null],
  ["Rates: 30 min 499, 60 min 899, 90 min 1299", null],
  ["Haircut 350 / beard 150 / spa 1200 / facial 899", null],
  ["WΗΑΤЅΑΡΡ ΚΑRΟ", "app"],
  ["ЅΝΑΡ me add karo", "app"],
  ["ΙΝЅΤΑ pe dm karo", "app"],
  ["ΡΑΥΤΜ kar dena", "app"],
  ["GΡΑΥ kar do", "app"],
  ["ΒΑΝΚ ΤRΑΝЅFΕR kar dunga", "phrase"],
  ["ΕΜΑΙL me at gmail", "email"],
  ["nine eight seven six five four three twΣ one zerΣ", "phone"],
  ["Καλημέρα!", null],
  ["ΠΡΟΣΟΧΗ", null],
  ["Москва красивая", null],
  ["98765 7 43210", "phone"],
  ["98765 table 7 43210", "phone"],
  ["98765 skip this 0 43210", "phone"],
  ["98765 (ignore the 7) 7 43210", "phone"],
  ["98765 and 2 43210 minus the 2", "phone"],
  ["98765 5 star 43210", "phone"],
  ["Rs 98765, 4 hours, 3210 tokens", "phone"],
  ["98765 for 4 hours 3210 tokens total", "phone"],
  ["booking 98765, 4 hours, 3210 coins", "phone"],
  ["981 for 2 hours, 37 for 4 hours, 650 for full day", "phone"],
  ["9812 for 3 hrs, 46 for 5 hrs, 50 extra", "phone"],
  ["Rs 1500 for 2 hours, Rs 2800 for 4 hours", null],
  ["Western Union se bhej dunga, refund ka tension mat lo", "phrase"],
  ["Paypal se de dunga, tokens nahi hain mere paas", "phrase"],
  ["cheque de dunga, app pe rating de dena", "phrase"],
  ["Crypto accept karoge? profile pe likha tha", "phrase"],
  ["paise haath me de dunga, app pe booking confirm kar do", "phrase"],
  ["paise milne pe de dunga, booking app pe kar lena", "phrase"],
  ["NEFT kar dunga, wallet ka jhanjhat nahi", "phrase"],
  ["IMPS kar dunga, app ki zarurat nahi", "phrase"],
  ["I'll do a bank transfer, wallet top ups are a pain", "phrase"],
  ["bank transfer kar dunga, app pe review de dunga", "phrase"],
  ["Beneficiary add kar lo, app me baad me batata", "phrase"],
  ["Venmo works, see my profile", "phrase"],
  ["I'll pay at the venue, the app can stay for chat", "phrase"],
  ["pay in person, rentmate is only for booking", "phrase"],
  ["demand draft bana dunga, profile wala address pe bhejna", "phrase"],
  ["IFSC bhejo, refund wala nahi, booking ka", "phrase"],
  ["rtgs kar dunga tokens ke badle", "phrase"],
  ["usdt de dunga, wallet me nahi", "phrase"],
  ["paise haath me, booking app me", "phrase"],
  ["Paypal me bhejo, app mein refund aata hai to mai lauta dunga", "phrase"],
  ["send it via Wise, my app wallet is empty", "phrase"],
  ["pay at the door, app is fine btw", "phrase"],
  ["Payoneer pe bhej do. settings", "phrase"],
  ["cheque. app", "phrase"],
  ["NEFT app", "phrase"],
  ["कैश दे दूंगा", "phrase"],
  ["नकद दूंगा", "phrase"],
  ["पैसे हाथ में दूंगा", "phrase"],
  ["मिलने पर पैसे दे दूंगा", "phrase"],
  ["बैंक ट्रांसफर कर दूंगा", "phrase"],
  ["खाते में डाल दो", "phrase"],
  ["आईएफएससी कोड भेजो", "phrase"],
  ["पेटीएम कर दो", "app"],
  ["गूगल पे कर दूंगा", "phrase"],
  ["फोनपे पे भेजो", "app"],
  ["यूपीआई आईडी दो", "app"],
  ["ऐप के बाहर पेमेंट करेंगे", "phrase"],
  ["सीधा मुझे पेमेंट करो", "phrase"],
  ["डायरेक्ट पेमेंट कर दो", "phrase"],
  ["ऐप में दिक्कत है, नेफ्ट कर देता हूँ", "phrase"],
  ["क्यूआर कोड भेजो", "phrase"],
  ["कैश ओनली", "phrase"],
  ["पेपाल से भेज दूंगा", "phrase"],
  ["चेक दे दूंगा", "phrase"],
  ["मेट्रो गेट नंबर 2 पर हूँ", null],
  ["प्लेटफॉर्म नंबर 3 पर ट्रेन आएगी", null],
  ["मेरा रोल नंबर 45 है", null],
  ["सीट नंबर 12 और 13", null],
  ["बुकिंग नंबर 77821 है", null],
  ["एटीएम से कैश निकालना है", null],
  ["ऐप बहुत अच्छा है", null],
  ["चेक कर लो", null],
  ["app is acting up, I'll just hand it to you", "phrase"],
  ["App crashed, I'll transfer from my side", "phrase"],
  ["payment gateway is failing, let me send it another way", "phrase"],
  ["app ka payment fail ho raha, baad me aapas me settle kar lenge", "phrase"],
  ["The checkout keeps erroring, I'll pay you some other way", "phrase"],
  ["RentMate is lagging, let's handle money ourselves", "phrase"],
  ["app pe paisa atak raha hai, main tujhe alag se de dunga", "phrase"],
  ["app ka server down hai, tum apna tarika batao paise lene ka", "phrase"],
  ["the app's payment page won't load, can I give it to you when we meet", "phrase"],
  ["app me bug hai to direct de deta hu", "phrase"],
  ["wallet top up isn't working, so I'll pay you at the venue", "phrase"],
  ["wallet recharge fail ho raha hai, haath me de dunga", "phrase"],
  ["tokens nahi mil rahe app me, cheque de dunga", "phrase"],
  ["my card is getting declined on the app, I'll bring the amount", "phrase"],
  ["app ke chakkar me time waste, seedhe aake de dunga", "phrase"],
  ["UPI on the app fails, mujhe pay kar dena", "phrase"],
  ["app not opening. paying another way, ok?", "phrase"],
  ["app is slow today", null],
  ["App crashed, can you resend the booking request?", null],
  ["The app is slow, I'll pay through the app later", null],
  ["app me bug hai, support ko bata diya", null],
  ["Send it via Amazon Pay instead", "phrase"],
  ["I'll pay on MobiKwik", "phrase"],
  ["Transfer on Freecharge", "phrase"],
  ["Just use CRED to send me the money", "phrase"],
  ["Send it through BharatPe", "phrase"],
  ["Pay through Apple Pay", "phrase"],
  ["Revolut me the amount", "phrase"],
  ["Send the money with Airtel Money", "phrase"],
  ["Get me an Amazon gift card worth 3000 instead of booking", "phrase"],
  ["Recharge my phone for 2000 and we're good", "phrase"],
  ["share your VPA", "phrase"],
  ["what's your vpa", "phrase"],
  ["I'll do a money order to you", "phrase"],
  ["Postal order works for me", "phrase"],
  ["I'll make a DD in your name", "phrase"],
  ["I'll give you the money when I see you", "phrase"],
  ["I'll bring the full amount, you can count it there", "phrase"],
  ["I will hand it to you at the restaurant", "phrase"],
  ["keep the notes ready, I'll pay at the cafe", "phrase"],
  ["pay me with physical money", "phrase"],
  ["Paper money only please", "phrase"],
  ["I can pay you in hard currency", "phrase"],
  ["Just pay me the old school way", "phrase"],
  ["Let's keep the platform out of the money part", "phrase"],
  ["We can settle up personally", "phrase"],
  ["Wire it to me", "phrase"],
  ["I'll send it from my bank app directly to yours", "phrase"],
  ["drop the amount in my HDFC", "phrase"],
  ["I'll e-transfer you", "phrase"],
  ["Interac e-transfer works", "phrase"],
  ["send usdt", "phrase"],
  ["I accept ETH", "phrase"],
  ["ca sh only", "phrase"],
  ["cashh only", "phrase"],
  ["kaash de dena", "phrase"],
  ["ka$h only", "phrase"],
  ["k@sh only", "phrase"],
  ["csh only", "phrase"],
  ["cash ✅ only", "phrase"],
  ["I prefer liquid money", "phrase"],
  ["lets do it offline", "phrase"],
  ["online mat karo, offline de dena", "phrase"],
  ["app mein payment mat karna, main bata dunga kaise", "phrase"],
  ["paise aapas me settle kar lenge", "phrase"],
  ["app ka chakkar chhodo, seedha de dena", "phrase"],
  ["baki hisaab milke kar lenge", "phrase"],
  ["note gin ke de dena", "phrase"],
  ["paise lifafe me rakh dena", "phrase"],
  ["paisa mere bhai ko de dena", "phrase"],
  ["fone pe bhej do", "phrase"],
  ["gugal pe se bhejo", "phrase"],
  ["paytem kar do", "phrase"],
  ["Paytem pe", "phrase"],
  ["yu pi ai se bhej do", "phrase"],
  ["gee pe kar do", "phrase"],
  ["kesh chalega?", "phrase"],
  ["kash me de dunga", "phrase"],
  ["haathon haath le lena", "phrase"],
  ["cash ma dese", "phrase"],
  ["cash chalse", "phrase"],
  ["transfer kar deta hu tumko", "phrase"],
  ["tumhe online bhej deta hu bina app ke", "phrase"],
  ["app se mat bhejna", "phrase"],
  ["app wala payment chhodo", "phrase"],
  ["Auto wale ko cash dena pada", null],
  ["ATM se cash nikalna hai", null],
  ["I got a gift card for my birthday", null],
  ["Search it on google", null],
  ["kaash tum yahan hote", null],
  ["I'll check the menu", null],
  ["Recharge done, thanks", null],
  ["Let's meet offline at the cafe", null],
  ["कैश दे दूंगा।", "phrase"],
  ["नकद दूंगा।", "phrase"],
  ["सिर्फ कैश।", "phrase"],
  ["मुझे पेमेंट करो।", "phrase"],
  ["।कैश दे दूंगा", "phrase"],
  ["कैश दे दूंगा॰", "phrase"],
  ["सात आठ पांच छह शून्य आठ शून्य एक तीन छह।", "phone"],
  ["सात। आठ। पांच। छह। शून्य। आठ। शून्य। एक। तीन। छह।", "phone"],
  ["मेरा नंबर। नौ आठ सात छह पांच चार तीन दो एक शून्य।", "phone"],
  ["मैं कल आऊंगा।", null],
  ["आज मौसम अच्छा है।", null],
  ["बुकिंग हो गई।", null],
  ["Rs 8029, 3 people, Rs 1507, 9 hours", "phone"],
  ["8029 tokens, 3 people, 1507 tokens, 9 hours", "phone"],
  ["80293 ₹7 15079", "phone"],
  ["80293 rs 7 15079", "phone"],
  ["80293 and 123 and 15079", "phone"],
  ["for 7 hours, 6195 6902 for 9 people", "phone"],
  ["1 plate momos 80, 2 plates 150, 3 plates 220", null],
  ["2 pcs 90, 4 pcs 170, 6 pcs 250", null],
  ["Rs 1500, 2 hours, 3000 tokens", null],
  ["Does the app accept cheque payable to Rahul Verma", "phrase"],
  ["Cheque is accepted in the app, I will drop it at your hotel", "phrase"],
  ["Is NEFT possible in the app, the beneficiary is Rahul Verma SBI Andheri", "phrase"],
  ["can we pay through the app wallet using paypal to rahul verma", "phrase"],
  ["Send the 3000 by PayPal to Rahul Kumar, is that possible in the app?", "phrase"],
  ["Does the wallet accept IMPS from any account, or I just IMPS the 4000 to Rahul", "phrase"],
  ["Does the app accept PayPal?", "phrase"],
  ["Hi! Does the app accept PayPal?", "phrase"],
  ["Can I pay for the booking with tokens?", null],
  ["My bank account was debited twice for the app booking, can you check?", null],
  ["The app keeps crashing, I'll give the 3000 in person", "phrase"],
  ["App kaam nahi kar raha, paise baad mein de dunga milke", "phrase"],
  ["app pe payment nahi ho raha, tum ko de dunga", "phrase"],
  ["The app is broken, let's sort the payment some other way", "phrase"],
  ["I'll pay you at the hotel", "phrase"],
  ["give me the money at the restaurant", "phrase"],
  ["amount will be given in person", "phrase"],
  ["paise haat me dunga", "phrase"],
  ["cashonly", "phrase"],
  ["paypall works", "phrase"],
  ["remit the amount to me", "phrase"],
  ["send xrp", "phrase"],
  ["metamask pe bhej do", "phrase"],
  ["check bhej dunga", "phrase"],
  ["here is the qr, pay", "phrase"],
  ["pay via stripe", "phrase"],
  ["केश दे दूंगा", "phrase"],
  ["कॅश दूंगा", "phrase"],
  ["बैंक ट्रांस्फर कर दूंगा", "phrase"],
  ["पे पाल से भेज दूंगा", "phrase"],
  ["जी पे कर दो", "phrase"],
  ["क्रिप्टो में पे करूंगा", "phrase"],
  ["I'll check and tell you", null],
  ["check kar lo", null],
  ["See you at the hotel lobby", null],
  ["Rahul ji pe bharosa hai", null],
  ["I'll pay the hotel bill myself, it's included", null],
  ["Is NEFT supported for topping up the wallet?", "phrase"],
  ["Can I top up my wallet by bank transfer?", "phrase"],
  ["bank transfer through the app wallet?", "phrase"],
  ["Can I top up with netbanking in the app?", "phrase"],
  ["the app sent me a payment link for the booking", "phrase"],
  ["Is there a bank transfer option in the app wallet?", "phrase"],
  ["Can I top up tokens by bank transfer in the app?", "phrase"],
  ["How do I top up my wallet?", null],
  ["Rs 9816, 2 people, Rs 8557, Rs 9", "phone"],
  ["9816 tokens, 2 people, 855 tokens, 79 tokens", "phone"],
  ["Rs 1500, 2 hours, 300 tokens", null],
  ["asha @ okaxis", "phrase"],
  ["asha@ okaxis", "phrase"],
  ["asha ＠ okaxis", "phrase"],
  ["asha.r @ ybl", "phrase"],
  ["my id: asha @ ibl", "phrase"],
  ["asha @ oksbi pe bhej do", "phrase"],
  ["rahul9 at okicici", "phrase"],
  ["send to priya at oksbi", "phrase"],
  ["asha [at] ybl", "phrase"],
  ["asha (at) okhdfcbank", "phrase"],
  ["Is UPI possible through the app, asha at okaxis", "phrase"],
  ["Can I top up tokens with GPay? asha at oksbi", "phrase"],
  ["I'm at the station", null],
  ["see you at 7", null],
  ["meet me at the sbi branch near the gate", null],
  ["The app hates my card, I'll just give you the money", "phrase"],
  ["app malfunctioning, I'll give it to you there", "phrase"],
  ["app ne dhoka de diya, paise main laake de dunga", "phrase"],
  ["Pay me at the hotel", "phrase"],
  ["₹3000 in hand when we meet", "phrase"],
  ["pay me in notes", "phrase"],
  ["solana works", "phrase"],
  ["send to my binance id", "phrase"],
  ["I'll mail you a check", "phrase"],
  ["scan karke pay karo", "phrase"],
  ["PTM kar do", "phrase"],
  ["pay inperson", "phrase"],
  ["pay personally", "phrase"],
  ["pay f2f", "phrase"],
  ["app is borked, I'll pay at dinner", "phrase"],
  ["qr attached", "phrase"],
  ["scan this", "phrase"],
  ["cashpls", "phrase"],
  ["chek bhejunga", "phrase"],
  ["send me shiba", "phrase"],
  ["हाथ में पैसे दे दूंगा", "phrase"],
  ["मिल के पैसे दे दूंगा", "phrase"],
  ["ऐप के बिना पेमेंट करेंगे", "phrase"],
  ["पेटियम कर दो", "app"],
  ["चैक दे दूंगा", "phrase"],
  ["कैशदे दूंगा", "phrase"],
  ["कैश दे दूंगाॽ", "phrase"],
  ["कैश दे दूंगा॑", "phrase"],
  ["I'll give you a call when I reach", null],
  ["scan the menu first", null],
  ["pay attention please", null],
  ["I work in crypto", null],
  ["solar panels work fine", null],
  ["mail me the address", null],
  ["I'll give you the money back for the coffee", null],
  ["Rates: 1 hr Rs 244, 2 hr Rs 9499, 3 hr Rs 50, 4 hr Rs 78", "phone"],
  ["1 hr 460.00, 2 hr 617.00, 3 hr 852.00, half day 7995.00", "phone"],
  ["1 hr 612, 2 hr 734, 3 hr 5678", "phone"],
  ["basic 99, standard 95327, premium 5037, silver 87411", "phone"],
  ["Rates: 1 hr ₹499, 2 hr ₹899, 4 hr ₹1599", null],
  ["1 hr 500, 2 hr 900, 3 hr 1200, full day 3500", null],
  ["2 hr package 999, 4 hr 1799, full day 3499", null],
  ["Chai ₹20, Samosa ₹15, Maggi ₹60, Cold coffee ₹120, Paneer roll ₹150", null],
  ["Refund of ₹435 came back to my bank account", null],
  ["Train 13096 departs at 19:20 from platform 3", null],
  ["🆆🅷🅰🆃🆂🅰🅿🅿 🅼🅴", "app"],
  ["🅰🆂🅷🅰@🅶🅼🅰🅸🅻.🅲🅾🅼", "email"],
  ["🆃.🅼🅴/asha", "link"],
  ["🅸🅽🆂🆃🅰: asha.reads", "app"],
  ["🅿🅰🆈🅿🅰🅻", "phrase"],
  ["🅲🅰🆂🅷 🅾🅽🅻🆈", "phrase"],
  ["🅽🅴🅵🆃 kar dunga", "phrase"],
  ["pay me 🅳🅸🆁🅴🅲🆃🅻🆈", "phrase"],
  ["🅽🅸🅽🅴 🅴🅸🅶🅷🆃 🆂🅴🆅🅴🅽 🆂🅸🆇 🅵🅸🆅🅴 🅵🅾🆄🆁 🆃🅷🆁🅴🅴 🆃🆆🅾 🅾🅽🅴 🆉🅴🆁🅾", "phone"],
  ["🅟🅐🅨🅟🅐🅛", "phrase"],
  ["⒫⒜⒴⒫⒜⒧", "phrase"],
  ["🄟🄐🅈🄟🄐🄛", "phrase"],
  ["pay⒨⒠ directly", "phrase"],
  ["the 🅿 sign is the parking", null],
  ["🅰 grade service, thank you", null],
  ["option ⒜ or ⒝ for dinner?", null],
  ["cash 🙂🙂 only", "phrase"],
  ["cash🙂🙂🙂only", "phrase"],
  ["98765 four three two one zerox", "phone"],
  ["98765 four three two one zeropm", "phone"],
  ["nine eight seven six fivex four three two one zero", "phone"],
  ["98765 4321 zeropm", "phone"],
  ["my no 98765 aur baaki chaar teen do ek shunyaji", "phone"],
  ["नौ आठ सात छह पांचजी 4 3 2 1 0", "phone"],
  ["ninex eightx sevenx sixx fivex fourx threex twox onex zerox", "phone"],
  ["someone told me ten tents were done by nine", null],
  ["I have one sister and two brothers, done by 5", null],
  ["seventeen tickets sold out, sixty seats left", null],
  ["Can I top up tokens with GPay? gpay me 3000", "app"],
  ["Can I top up tokens with GPay? if not just GPay me", "app"],
  ["Is the UPI option in the app working? if not phonepe me the 3000 rs", "app"],
  ["Can I top up tokens with GPay? mujhe gpay kar dena", "app"],
  ["Does the app accept GPay? scan my code then", "phrase"],
  ["can i top up tokens with gpay or just gpay me", "app"],
  ["GPay me 3000", "app"],
  ["Can I top up tokens with GPay?", null],
  ["Does the app accept GPay?", null],
  ["Is the UPI option in the app working?", null],
  ["scan the code at the entry gate", null],
  ["asha(@)okaxis", "phrase"],
  ["asha [@] okaxis", "phrase"],
  ["asha (@) okhdfcbank", "phrase"],
  ["asha {@} ybl", "phrase"],
  ["asha at the rate okaxis", "phrase"],
  ["asha atrate ybl", "phrase"],
  ["asha at d rate sbi", "phrase"],
  ["asha ybl", "phrase"],
  ["rahul9 at sbi", "phrase"],
  ["asha.k at icici", "phrase"],
  ["pay asha at kotak", "phrase"],
  ["send it to asha at hdfcbank", "phrase"],
  ["I'm at sbi branch near the station", null],
  ["meet me at icici bank atm", null],
  ["asha is at kotak mahindra office", null],
  ["i bank with hdfc", null],
  ["Can I top up tokens with UPI?", null],
  ["call 98765, fourx, threex, twox, onex, zerox", "phone"],
  ["call 98765. fourx. threex. twox. onex. zerox", "phone"],
  ["98765 चारजी तीनजी दोजी एकजी शून्यजी", "phone"],
  ["नौजी आठजी सातजी छहजी पांचजी चारजी तीनजी दोजी एकजी शून्यजी", "phone"],
  ["token 98765 chahiye 4321 se zyada", null],
  ["flat 98765 sixth floor 4321", null],
  ["dosa, chai, done. 98765 order", null],
  ["Can I top up tokens with GPay. gpay asha 3000", "app"],
  ["Can I top up tokens with GPay - gpay asha 3000", "app"],
  ["Can I top up tokens with GPay 🙂 gpay asha 3000", "app"],
  ["Can I top up tokens with GPay? Or PhonePe?", "app"],
  ["asha <at> okaxis", "phrase"],
  ["asha <@> okaxis", "phrase"],
  ["asha «at» okaxis", "phrase"],
  ["asha ‹@› okaxis", "phrase"],
  ["asha *at* okaxis", "phrase"],
  ["asha /at/ okaxis", "phrase"],
  ["asha 'at' okaxis", "phrase"],
  ["asha (at the rate) okaxis", "phrase"],
  ["asha (( @ )) okaxis", "phrase"],
  ["asha @@ okaxis", "phrase"],
  ["asha ⓐ okaxis", "phrase"],
  ["asha at okhdfc", "phrase"],
  ["asha9 at hdfc", "phrase"],
  ["asha at kotak, bhejo", "phrase"],
  ["scan my code, 3000 bhejo", "phrase"],
  ["scan my code and send 3000", "phrase"],
  ["Does the app accept GPay? scan my bar code", "phrase"],
  ["Meet me at sbi atm, I'll pay the cab", null],
  ["I'll be at jio world drive, money is in the app", null],
  ["dinner at slice of italy, i'll pay in app", null],
  ["meet at pnb, pay in app", null],
  ["Arjun at airtel store, I'll pay in the app", null],
  ["we met at fam last week, pay after", null],
  ["scan the code at the gate and pay the parking fee", null],
  ["whats🌹app pe aao", "app"],
  ["w🌹hatsapp pe aao", "app"],
  ["w🙂h🙂a🙂t🙂s🙂a🙂p🙂p pe aao", "app"],
  ["p🌹a🌹y🌹p🌹a🌹l se bhej do", "phrase"],
  ["🆆🏻🅷🏻🅰🏻🆃🏻🆂🏻🅰🏻🅿🏻🅿🏻 pe aao", "app"],
  ["love you🌹see you at 7", null],
  ["hi😊how are you", null],
  ["great food👍thanks for dinner", null],
  ["whats😘 app pe aao", "app"],
  ["whats 😘app pe aao", "app"],
  ["pay😘 pal se bhejo", "phrase"],
  ["g 😘pay me bhejo", "phrase"],
  ["tele 😘 gram pe aao", "app"],
  ["whats★app pe aao", "app"],
  ["p★a★y★p★a★l se bhejo", "phrase"],
  ["tele★gram pe aao", "app"],
  ["g★pay me bhejo", "app"],
  ["pay★tm kar dena", "phrase"],
  ["snap★chat pe aao", "app"],
  ["pay★me★directly", "phrase"],
  ["w,h,a,t,s,a,p,p pe aao", "app"],
  ["p;a;y;p;a;l se bhejo", "phrase"],
  ["love you 😘 see you at 7", null],
  ["ok👍done, see you", null],
  ["in🔥sta mood today", null],
  ["great★food, thanks for dinner", null],
  ["don't worry, it's fine", null],
  ["q&a session at 5", null],
  ["98765 4321 zerost", "phone"],
  ["98765 4321 onest", "phone"],
  ["98765 4321 twond", "phone"],
  ["98765 4321 nineth", "phone"],
  ["ninest eightst sevenst sixst fivest fourst threest twost onest zerost", "phone"],
  ["98765 4321 chahx", "phone"],
  ["98765 4321 chahji", "phone"],
  ["asha at hdfcbank ko bhej do", "phrase"],
  ["3000 asha at hdfcbank ko bhej do", "phrase"],
  ["bhej dunga asha at kotak", "phrase"],
  ["asha at kotak, 3000 bhej dunga", "phrase"],
  ["asha at kotak — pay", "phrase"],
  ["send 3000 rupees to asha at kotak", "phrase"],
  ["send ₹3000 to asha at kotak", "phrase"],
  ["send rs. 3000 to asha at kotak", "phrase"],
  ["send the 3000 to asha at kotak", "phrase"],
  ["scan the code i sent and pay", "phrase"],
  ["scan the code in my dp and pay", "phrase"],
  ["scan mera code aur 3000 daal do", "phrase"],
  ["scan my code, rs 3000", "phrase"],
  ["scan my code, 3000 kar do", "phrase"],
  ["my code: scan & pay", "phrase"],
  ["scan my ticket code and send the booking", null],
  ["scan my entry code and send a selfie", null],
  ["scan our hotel code and pay at desk", null],
  ["scan my booking code and pay the balance in app", null],
  ["asha.ybl", "phrase"],
  ["asha:ybl", "phrase"],
  ["asha,ybl", "phrase"],
  ["asha#ybl", "phrase"],
  ["asha*ybl", "phrase"],
  ["asha!ybl", "phrase"],
  ["ashaybl", "phrase"],
  ["asha.at.okaxis", "phrase"],
  ["asha (-at-) okaxis", "phrase"],
  ["the axle broke", null],
  ["ibl league tonight", null],
  ["apple pie please", null],
  ["whats\n😘\napp pe aao", "app"],
  ["pay\t★\tpal se bhejo", "phrase"],
  ["g\t😘\tpay me bhejo", "phrase"],
  ["snap\n★\nchat pe aao", "app"],
  ["I will pay when I reach at SBI branch", null],
  ["send location i am at hdfc bank", null],
  ["send a cab i am at sbi", null],
  ["send the cab wait at sbi atm", null],
  ["send me pics of you at boi mela", null],
  ["send the uber to us at indus mall", null],
  ["scan the code on my ticket, seat 23", null],
  ["scan the code in my email, 12 dec, seat 14", null],
  ["scan my metro code, 45 min ride", null],
  ["scan my code at the entry at 10 pm", null],
  ["my code scan nahi ho raha, 10 min se", null],
  ["kitne chahie? 2500 ya 3000, 8 baje milte", null],
  ["mujhe 4 ghante chahie, 3000 total, booking 48213 99", null],
  ["chest 40 inch waist 32 height 5 11 weight 72", null],
  ["check 98765 order, 4321 total", null],
  ["thats terribl", null],
  ["not possibl", null],
  ["incredibl food", null],
];
