-- Contact-detail guard, version 11: windowed phone numbers, spoken digits next to written ones, Unicode look-alikes,
-- fewer false refusals and a bounded split check (seventh independent review of 529f90c). Append-only.
-- Replaces private.contact_normalise, private.contact_phone_in, private.contact_has_phone, private.contact_rules
-- (version 10) and private.reject_split_contact (version 9); adds private.contact_window_phone and
-- private.contact_split_tail. private.contact_info_joined, private.contact_exempt_unit and private.screen_booking_message
-- are unchanged. apps/web/src/contactGuard.ts mirrors every step: the changed regular expressions are generated from its
-- *_SOURCE strings and apps/web/src/contactGuardV11.test.ts checks they appear here verbatim; the look-alike table is
-- generated once (scripts/gen-contact-lookalikes.py) into both.
--
-- The seventh review found:
--  * H: "98765x43210", "98765 something 43210", "987 then 654 then 3210", "nine 8 seven 6 five 4 three 2 one 0",
--    "nine8765four3210" and Hindi digit words ("do", "chaar") hid a number;
--  * M: Latin letters with strokes and hooks ("đirectly", "direcŧly"), insular and Armenian look-alikes were not read;
--  * M: "my bank account was debited twice", "We need cash. Any ATM nearby?" and price lists ("700 800 900 1000")
--    were refused;
--  * L: re-running v10 failed on "create function private.contact_phone_in"; the split check read whole earlier
--    messages (up to about 1.7 s for six long messages).
-- Version 11:
--  * up to four groups of two or more digits within 40 characters are read together whatever is between them; a run
--    that is exactly a mobile number is refused unless two of its groups are amounts or labels (price lists, addresses
--    and booking summaries stay allowed); one letter between digits separates them like a space;
--  * "#" (a separator) starts or ends a number only next to a single stray digit;
--  * any spoken digit next to a written one is read, with the Hindi "do", "chaar", "chhah", "chah" and "sunya";
--  * 824 more look-alike code points (Unicode confusables.txt plus Latin letter names), the same table in the apps;
--  * "bank account" alone, and "we need cash", are allowed; a transfer to a person or asking for someone's account is
--    still refused;
--  * the split check reads the last 200 characters of each earlier message.
-- Every function is "create or replace": re-running this file is harmless. The stored message is never changed.

create or replace function private.contact_normalise(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  t text;
begin
  -- Compatibility forms (full-width letters, ligatures) and accents are folded: "ｄírect" reads "direct".
  t := lower(normalize(regexp_replace(normalize(coalesce(p_text, ''), NFKD), '[\u0300-\u036f]', '', 'g'), NFKC));
  -- Every Unicode decimal digit and the Unicode 16 outlined letters and digits as ASCII; Cyrillic and Greek look-alikes,
  -- full-width @ and dot (DIGIT_FROM/CONFUSABLE_FROM in contactGuard.ts, the same code points in the same order).
  t := translate(t,
    U&'\0660\0661\0662\0663\0664\0665\0666\0667\0668\0669\06F0\06F1\06F2\06F3\06F4\06F5\06F6\06F7\06F8'
    || U&'\06F9\07C0\07C1\07C2\07C3\07C4\07C5\07C6\07C7\07C8\07C9\0966\0967\0968\0969\096A\096B\096C\096D'
    || U&'\096E\096F\09E6\09E7\09E8\09E9\09EA\09EB\09EC\09ED\09EE\09EF\0A66\0A67\0A68\0A69\0A6A\0A6B\0A6C'
    || U&'\0A6D\0A6E\0A6F\0AE6\0AE7\0AE8\0AE9\0AEA\0AEB\0AEC\0AED\0AEE\0AEF\0B66\0B67\0B68\0B69\0B6A\0B6B'
    || U&'\0B6C\0B6D\0B6E\0B6F\0BE6\0BE7\0BE8\0BE9\0BEA\0BEB\0BEC\0BED\0BEE\0BEF\0C66\0C67\0C68\0C69\0C6A'
    || U&'\0C6B\0C6C\0C6D\0C6E\0C6F\0CE6\0CE7\0CE8\0CE9\0CEA\0CEB\0CEC\0CED\0CEE\0CEF\0D66\0D67\0D68\0D69'
    || U&'\0D6A\0D6B\0D6C\0D6D\0D6E\0D6F\0DE6\0DE7\0DE8\0DE9\0DEA\0DEB\0DEC\0DED\0DEE\0DEF\0E50\0E51\0E52'
    || U&'\0E53\0E54\0E55\0E56\0E57\0E58\0E59\0ED0\0ED1\0ED2\0ED3\0ED4\0ED5\0ED6\0ED7\0ED8\0ED9\0F20\0F21'
    || U&'\0F22\0F23\0F24\0F25\0F26\0F27\0F28\0F29\1040\1041\1042\1043\1044\1045\1046\1047\1048\1049\1090'
    || U&'\1091\1092\1093\1094\1095\1096\1097\1098\1099\17E0\17E1\17E2\17E3\17E4\17E5\17E6\17E7\17E8\17E9'
    || U&'\1810\1811\1812\1813\1814\1815\1816\1817\1818\1819\1946\1947\1948\1949\194A\194B\194C\194D\194E'
    || U&'\194F\19D0\19D1\19D2\19D3\19D4\19D5\19D6\19D7\19D8\19D9\1A80\1A81\1A82\1A83\1A84\1A85\1A86\1A87'
    || U&'\1A88\1A89\1A90\1A91\1A92\1A93\1A94\1A95\1A96\1A97\1A98\1A99\1B50\1B51\1B52\1B53\1B54\1B55\1B56'
    || U&'\1B57\1B58\1B59\1BB0\1BB1\1BB2\1BB3\1BB4\1BB5\1BB6\1BB7\1BB8\1BB9\1C40\1C41\1C42\1C43\1C44\1C45'
    || U&'\1C46\1C47\1C48\1C49\1C50\1C51\1C52\1C53\1C54\1C55\1C56\1C57\1C58\1C59\A620\A621\A622\A623\A624'
    || U&'\A625\A626\A627\A628\A629\A8D0\A8D1\A8D2\A8D3\A8D4\A8D5\A8D6\A8D7\A8D8\A8D9\A900\A901\A902\A903'
    || U&'\A904\A905\A906\A907\A908\A909\A9D0\A9D1\A9D2\A9D3\A9D4\A9D5\A9D6\A9D7\A9D8\A9D9\A9F0\A9F1\A9F2'
    || U&'\A9F3\A9F4\A9F5\A9F6\A9F7\A9F8\A9F9\AA50\AA51\AA52\AA53\AA54\AA55\AA56\AA57\AA58\AA59\ABF0\ABF1'
    || U&'\ABF2\ABF3\ABF4\ABF5\ABF6\ABF7\ABF8\ABF9\FF10\FF11\FF12\FF13\FF14\FF15\FF16\FF17\FF18\FF19'
    || U&'\+0104A0\+0104A1\+0104A2\+0104A3\+0104A4\+0104A5\+0104A6\+0104A7\+0104A8\+0104A9\+010D30\+010D31'
    || U&'\+010D32\+010D33\+010D34\+010D35\+010D36\+010D37\+010D38\+010D39\+010D40\+010D41\+010D42\+010D43'
    || U&'\+010D44\+010D45\+010D46\+010D47\+010D48\+010D49\+011066\+011067\+011068\+011069\+01106A\+01106B'
    || U&'\+01106C\+01106D\+01106E\+01106F\+0110F0\+0110F1\+0110F2\+0110F3\+0110F4\+0110F5\+0110F6\+0110F7'
    || U&'\+0110F8\+0110F9\+011136\+011137\+011138\+011139\+01113A\+01113B\+01113C\+01113D\+01113E\+01113F'
    || U&'\+0111D0\+0111D1\+0111D2\+0111D3\+0111D4\+0111D5\+0111D6\+0111D7\+0111D8\+0111D9\+0112F0\+0112F1'
    || U&'\+0112F2\+0112F3\+0112F4\+0112F5\+0112F6\+0112F7\+0112F8\+0112F9\+011450\+011451\+011452\+011453'
    || U&'\+011454\+011455\+011456\+011457\+011458\+011459\+0114D0\+0114D1\+0114D2\+0114D3\+0114D4\+0114D5'
    || U&'\+0114D6\+0114D7\+0114D8\+0114D9\+011650\+011651\+011652\+011653\+011654\+011655\+011656\+011657'
    || U&'\+011658\+011659\+0116C0\+0116C1\+0116C2\+0116C3\+0116C4\+0116C5\+0116C6\+0116C7\+0116C8\+0116C9'
    || U&'\+0116D0\+0116D1\+0116D2\+0116D3\+0116D4\+0116D5\+0116D6\+0116D7\+0116D8\+0116D9\+0116DA\+0116DB'
    || U&'\+0116DC\+0116DD\+0116DE\+0116DF\+0116E0\+0116E1\+0116E2\+0116E3\+011730\+011731\+011732\+011733'
    || U&'\+011734\+011735\+011736\+011737\+011738\+011739\+0118E0\+0118E1\+0118E2\+0118E3\+0118E4\+0118E5'
    || U&'\+0118E6\+0118E7\+0118E8\+0118E9\+011950\+011951\+011952\+011953\+011954\+011955\+011956\+011957'
    || U&'\+011958\+011959\+011BF0\+011BF1\+011BF2\+011BF3\+011BF4\+011BF5\+011BF6\+011BF7\+011BF8\+011BF9'
    || U&'\+011C50\+011C51\+011C52\+011C53\+011C54\+011C55\+011C56\+011C57\+011C58\+011C59\+011D50\+011D51'
    || U&'\+011D52\+011D53\+011D54\+011D55\+011D56\+011D57\+011D58\+011D59\+011DA0\+011DA1\+011DA2\+011DA3'
    || U&'\+011DA4\+011DA5\+011DA6\+011DA7\+011DA8\+011DA9\+011DE0\+011DE1\+011DE2\+011DE3\+011DE4\+011DE5'
    || U&'\+011DE6\+011DE7\+011DE8\+011DE9\+011F50\+011F51\+011F52\+011F53\+011F54\+011F55\+011F56\+011F57'
    || U&'\+011F58\+011F59\+016130\+016131\+016132\+016133\+016134\+016135\+016136\+016137\+016138\+016139'
    || U&'\+016A60\+016A61\+016A62\+016A63\+016A64\+016A65\+016A66\+016A67\+016A68\+016A69\+016AC0\+016AC1'
    || U&'\+016AC2\+016AC3\+016AC4\+016AC5\+016AC6\+016AC7\+016AC8\+016AC9\+016B50\+016B51\+016B52\+016B53'
    || U&'\+016B54\+016B55\+016B56\+016B57\+016B58\+016B59\+016D70\+016D71\+016D72\+016D73\+016D74\+016D75'
    || U&'\+016D76\+016D77\+016D78\+016D79\+01CCF0\+01CCF1\+01CCF2\+01CCF3\+01CCF4\+01CCF5\+01CCF6\+01CCF7'
    || U&'\+01CCF8\+01CCF9\+01D7CE\+01D7CF\+01D7D0\+01D7D1\+01D7D2\+01D7D3\+01D7D4\+01D7D5\+01D7D6\+01D7D7'
    || U&'\+01D7D8\+01D7D9\+01D7DA\+01D7DB\+01D7DC\+01D7DD\+01D7DE\+01D7DF\+01D7E0\+01D7E1\+01D7E2\+01D7E3'
    || U&'\+01D7E4\+01D7E5\+01D7E6\+01D7E7\+01D7E8\+01D7E9\+01D7EA\+01D7EB\+01D7EC\+01D7ED\+01D7EE\+01D7EF'
    || U&'\+01D7F0\+01D7F1\+01D7F2\+01D7F3\+01D7F4\+01D7F5\+01D7F6\+01D7F7\+01D7F8\+01D7F9\+01D7FA\+01D7FB'
    || U&'\+01D7FC\+01D7FD\+01D7FE\+01D7FF\+01E140\+01E141\+01E142\+01E143\+01E144\+01E145\+01E146\+01E147'
    || U&'\+01E148\+01E149\+01E2F0\+01E2F1\+01E2F2\+01E2F3\+01E2F4\+01E2F5\+01E2F6\+01E2F7\+01E2F8\+01E2F9'
    || U&'\+01E4F0\+01E4F1\+01E4F2\+01E4F3\+01E4F4\+01E4F5\+01E4F6\+01E4F7\+01E4F8\+01E4F9\+01E5F1\+01E5F2'
    || U&'\+01E5F3\+01E5F4\+01E5F5\+01E5F6\+01E5F7\+01E5F8\+01E5F9\+01E5FA\+01E950\+01E951\+01E952\+01E953'
    || U&'\+01E954\+01E955\+01E956\+01E957\+01E958\+01E959\+01FBF0\+01FBF1\+01FBF2\+01FBF3\+01FBF4\+01FBF5'
    || U&'\+01FBF6\+01FBF7\+01FBF8\+01FBF9\A7F1\+01CCD6\+01CCD7\+01CCD8\+01CCD9\+01CCDA\+01CCDB\+01CCDC'
    || U&'\+01CCDD\+01CCDE\+01CCDF\+01CCE0\+01CCE1\+01CCE2\+01CCE3\+01CCE4\+01CCE5\+01CCE6\+01CCE7\+01CCE8'
    || U&'\+01CCE9\+01CCEA\+01CCEB\+01CCEC\+01CCED\+01CCEE\+01CCEF\+01CCF0\+01CCF1\+01CCF2\+01CCF3\+01CCF4'
    || U&'\+01CCF5\+01CCF6\+01CCF7\+01CCF8\+01CCF9'
    || U&'\0430\0435\043E\0440\0441\0443\0445\0456\0458\0455\0501\051B\051D\04CF\04BB\03B1\03BF\03B5\03C1\03BD\03B9\03BA\03C4\03C5\03C7\0131\0410\0415\041E\0420\0421\0423\0425\0406\0408\0405\04BA\0391\039F\0395\03A1\039D\0399\039A\03A4\03A5\03A7\FF20\FF0E'
    || U&'\1D00\0299\1D04\1D05\1D07\A730\0262\029C\026A\1D0A\1D0B\029F\1D0D\0274\1D0F\1D18\0280\A731\1D1B\1D1C\1D20\1D21\028F\1D22\0269\0251\0261\0275\01BF\0585\057D\0581\0570\0578\0566\0565\0555\054D\0575\13AA\AB7A\13F4\13FC\13DF\ABAF\13A0\AB70\13AC\AB7C\13C0\AB90\13BB\AB8B\13A5\AB75\13AB\AB7B\13E6\ABB6\13DE\ABAE\13B7\AB87\13E2\ABB2\13A1\AB71\13DA\ABAA\13A2\AB72\13D9\ABA9\13B3\AB83\13C3\AB93\13A9\AB79\13D4\ABA4\03F2\03F3\03B7\03BC\0475\04BD\0491\0433\043F\0457\+01F1E6\+01F1E7\+01F1E8\+01F1E9\+01F1EA\+01F1EB\+01F1EC\+01F1ED\+01F1EE\+01F1EF\+01F1F0\+01F1F1\+01F1F2\+01F1F3\+01F1F4\+01F1F5\+01F1F6\+01F1F7\+01F1F8\+01F1F9\+01F1FA\+01F1FB\+01F1FC\+01F1FD\+01F1FE\+01F1FF',
    '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789'
    || '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789'
    || '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789'
    || '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789'
    || '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789'
    || '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789'
    || '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789'
    || '012345678901234567890123456789012345678901234567890123456789sabcdefghijklmnopqrstuvwxyz0123456789'
    || 'aeopcyxijsdqwlhaoepviktuxiaeopcyxijshaoepniktyx@.'
    || 'abcdefghijklmnoprstuvwyziagopoughnqeoujaabbccddeegghhiijjkkllmmpprrssttvvwwzzyywwcjnuverrniabcdefghijklmnopqrstuvwxyz');
  -- v11: Unicode's look-alike table and every Latin letter with a stroke, hook or bar, as ASCII (LOOKALIKE_FROM and
  -- LOOKALIKE_TO in apps/web/src/contactLookalikes.ts).
  -- LOOKALIKES:BEGIN (generated by scripts/gen-contact-lookalikes.py; LOOKALIKE_FROM/LOOKALIKE_TO in
-- apps/web/src/contactLookalikes.ts, the same code points in the same order)
  t := translate(t,
    U&'\00D0\00D7\00D8\00F0\00F8\0110\0111\0126\0127\013F\0140\0141'
    || U&'\0142\0166\0167\0180\0181\0182\0183\0184\0185\0187\0188\0189'
    || U&'\018A\018B\018C\018D\0191\0192\0193\0196\0197\0198\0199\019A'
    || U&'\019D\019E\019F\01A4\01A5\01A6\01A7\01A8\01AB\01AC\01AD\01AE'
    || U&'\01B2\01B3\01B4\01B5\01B6\01B7\01BB\01BC\01BD\01C0\01E4\01E5'
    || U&'\01FE\01FF\021C\021D\0220\0221\0222\0223\0224\0225\0234\0235'
    || U&'\0236\0237\023A\023B\023C\023D\023E\023F\0240\0243\0244\0246'
    || U&'\0247\0248\0249\024B\024C\024D\024E\024F\0253\0255\0256\0257'
    || U&'\025C\025F\0260\0263\0266\0268\026B\026C\026D\026F\0271\0272'
    || U&'\0273\027C\027D\027E\0282\0284\0288\0289\028B\0290\0291\0292'
    || U&'\029B\029D\02A0\037F\0392\0396\0397\0398\039C\03B2\03B3\03B6'
    || U&'\03B8\03C2\03C3\03D1\03D2\03DC\03DD\03E8\03E9\03F1\03F4\03F9'
    || U&'\03FA\03FB\0411\0412\0417\041A\041C\041D\0422\042C\0431\0432'
    || U&'\0437\043A\043C\043D\0442\044C\045B\0461\0462\0463\0472\0473'
    || U&'\0474\047D\048C\048D\0493\0498\0499\049A\049B\049E\049F\04A2'
    || U&'\04A3\04AA\04AB\04AC\04AD\04AE\04AF\04B0\04B1\04B2\04B3\04BF'
    || U&'\04C0\04C7\04C8\04C9\04CA\04CD\04CE\04E0\04E1\04E8\04E9\050C'
    || U&'\050D\051C\054F\0561\0563\056A\057C\057F\0584\07CA\1010\101D'
    || U&'\10E7\10FF\1200\12D0\13BD\13BE\13C2\13CC\13CE\13CF\13D2\13D5'
    || U&'\13E7\13EB\13EE\13F2\13F3\13FA\13FB\142F\144C\146D\146F\148D'
    || U&'\14AA\14BF\1541\157C\157D\1587\15AF\15B4\15C5\15DE\15EA\15F0'
    || U&'\15F7\166D\166E\16B7\16C1\16D5\16D6\1D0C\1D11\1D26\1D6C\1D6D'
    || U&'\1D6E\1D6F\1D70\1D71\1D72\1D73\1D74\1D75\1D76\1D78\1D79\1D7B'
    || U&'\1D7C\1D7D\1D7E\1D80\1D81\1D82\1D83\1D84\1D85\1D86\1D87\1D88'
    || U&'\1D89\1D8A\1D8C\1D8D\1D8E\1D8F\1D91\1D92\1D96\1D99\1DA2\1E9A'
    || U&'\1E9D\1EFE\1EFF\1FBE\210F\212E\213D\2223\2228\222A\2296\229D'
    || U&'\22A4\22C1\22C3\22FF\2361\236C\2373\2374\2376\2378\237A\23FD'
    || U&'\2502\2573\27D9\292B\292C\2A2F\2A30\2C60\2C61\2C62\2C63\2C64'
    || U&'\2C65\2C66\2C67\2C68\2C69\2C6A\2C6B\2C6C\2C6E\2C71\2C72\2C73'
    || U&'\2C74\2C78\2C7A\2C7E\2C7F\2C85\2C8E\2C8F\2C92\2C93\2C94\2C95'
    || U&'\2C98\2C99\2C9A\2C9B\2C9E\2C9F\2CA2\2CA3\2CA4\2CA5\2CA6\2CA7'
    || U&'\2CA8\2CA9\2CAC\2CAD\2CCA\2CCB\2CCC\2CCD\2CD0\2CD1\2CD2\2CD3'
    || U&'\2D31\2D38\2D39\2D41\2D4F\2D54\2D55\2D5D\3007\A4D0\A4D1\A4D2'
    || U&'\A4D3\A4D4\A4D6\A4D7\A4D9\A4DA\A4DC\A4DD\A4DF\A4E0\A4E1\A4E2'
    || U&'\A4E3\A4E6\A4E7\A4EA\A4EB\A4EC\A4EE\A4F0\A4F2\A4F3\A4F4\A644'
    || U&'\A645\A647\A695\A6DF\A6EF\A740\A741\A742\A743\A744\A745\A748'
    || U&'\A749\A74A\A74B\A74C\A74D\A750\A751\A752\A753\A754\A755\A756'
    || U&'\A757\A758\A759\A75A\A75B\A75E\A75F\A761\A76A\A76B\A76E\A76F'
    || U&'\A779\A77A\A77B\A77C\A77D\A782\A783\A784\A785\A786\A787\A78E'
    || U&'\A790\A791\A792\A793\A794\A795\A796\A797\A798\A799\A79F\A7A0'
    || U&'\A7A1\A7A2\A7A3\A7A4\A7A5\A7A6\A7A7\A7A8\A7A9\A7AA\A7AB\A7AC'
    || U&'\A7AD\A7AE\A7AF\A7B2\A7B3\A7B4\A7B5\A7B8\A7B9\A7C4\A7C5\A7C6'
    || U&'\A7C7\A7C8\A7C9\A7CA\AB32\AB34\AB35\AB36\AB37\AB38\AB39\AB3A'
    || U&'\AB3B\AB3D\AB3E\AB46\AB47\AB48\AB49\AB4B\AB4C\AB4E\AB52\AB53'
    || U&'\AB56\AB57\AB58\AB59\AB5A\AB74\AB81\AB8D\AB8E\AB92\AB9C\AB9E'
    || U&'\AB9F\ABA2\ABA5\ABB7\ABBB\ABBE\FFE8\+01018E\+010196\+010197\+010282\+010286'
    || U&'\+010287\+01028A\+010290\+010292\+010295\+010296\+010297\+0102A0\+0102A1\+0102A2\+0102A5\+0102AB'
    || U&'\+0102B0\+0102B1\+0102B2\+0102B4\+0102CF\+0102F5\+010301\+010302\+010309\+010311\+010315\+010317'
    || U&'\+01031A\+010320\+010322\+010404\+010415\+01041B\+010420\+01042C\+01043D\+010443\+010448\+0104B4'
    || U&'\+0104C2\+0104CE\+0104D2\+0104DC\+0104EA\+0104F6\+0104FA\+010513\+010516\+010518\+01051C\+01051D'
    || U&'\+010525\+010526\+010527\+0114C5\+011706\+01170A\+01170E\+01170F\+0118A0\+0118A2\+0118A3\+0118A4'
    || U&'\+0118A6\+0118A9\+0118AC\+0118AE\+0118AF\+0118B2\+0118B5\+0118B8\+0118BB\+0118BC\+0118C0\+0118C1'
    || U&'\+0118C2\+0118C3\+0118C4\+0118C6\+0118C8\+0118C9\+0118CA\+0118CC\+0118CE\+0118CF\+0118D2\+0118D5'
    || U&'\+0118D6\+0118D7\+0118D8\+0118DB\+0118DC\+0118EC\+0118EF\+0118F2\+016F08\+016F0A\+016F16\+016F28'
    || U&'\+016F35\+016F3A\+016F3B\+016F40\+016F42\+016F43\+01D206\+01D20D\+01D212\+01D213\+01D216\+01D21A'
    || U&'\+01D22A\+01D6A4\+01D6A8\+01D6A9\+01D6AC\+01D6AD\+01D6AE\+01D6AF\+01D6B0\+01D6B1\+01D6B3\+01D6B4'
    || U&'\+01D6B6\+01D6B8\+01D6B9\+01D6BB\+01D6BC\+01D6BE\+01D6C2\+01D6C4\+01D6C8\+01D6C9\+01D6CA\+01D6CE'
    || U&'\+01D6D0\+01D6D2\+01D6D4\+01D6D6\+01D6DD\+01D6E0\+01D6E2\+01D6E3\+01D6E6\+01D6E7\+01D6E8\+01D6E9'
    || U&'\+01D6EA\+01D6EB\+01D6ED\+01D6EE\+01D6F0\+01D6F2\+01D6F3\+01D6F5\+01D6F6\+01D6F8\+01D6FC\+01D6FE'
    || U&'\+01D702\+01D703\+01D704\+01D708\+01D70A\+01D70C\+01D70E\+01D710\+01D717\+01D71A\+01D71C\+01D71D'
    || U&'\+01D720\+01D721\+01D722\+01D723\+01D724\+01D725\+01D727\+01D728\+01D72A\+01D72C\+01D72D\+01D72F'
    || U&'\+01D730\+01D732\+01D736\+01D738\+01D73C\+01D73D\+01D73E\+01D742\+01D744\+01D746\+01D748\+01D74A'
    || U&'\+01D751\+01D754\+01D756\+01D757\+01D75A\+01D75B\+01D75C\+01D75D\+01D75E\+01D75F\+01D761\+01D762'
    || U&'\+01D764\+01D766\+01D767\+01D769\+01D76A\+01D76C\+01D770\+01D772\+01D776\+01D777\+01D778\+01D77C'
    || U&'\+01D77E\+01D780\+01D782\+01D784\+01D78B\+01D78E\+01D790\+01D791\+01D794\+01D795\+01D796\+01D797'
    || U&'\+01D798\+01D799\+01D79B\+01D79C\+01D79E\+01D7A0\+01D7A1\+01D7A3\+01D7A4\+01D7A6\+01D7AA\+01D7AC'
    || U&'\+01D7B0\+01D7B1\+01D7B2\+01D7B6\+01D7B8\+01D7BA\+01D7BC\+01D7BE\+01D7C5\+01D7C8\+01D7CA\+01DF04'
    || U&'\+01DF09\+01DF11\+01DF13\+01DF16\+01DF1A\+01DF1B\+01DF1D\+01DF1E\+01DF25\+01DF26\+01DF27\+01DF28'
    || U&'\+01DF29\+01DF2A\+01E8C7\+01E8CB\+01F708\+01F714\+01F74C\+01F768',
    'dxododdhhllllttbbbbbbccddddgffgllkklnnoppr22ttttvyyzz3255lggoo33nd88zzlntjaccltszbueejjqrryybcdd'
    || '3jgyhllllwmnnrrrsjtuvzz3gjqjbzhombyzocooyff22pocmmbb3kmhtbbb3kmhtbhwbboovwbbr33kkkkhhccttyyyyxxe'
    || 'lhhhhmm33ooggwswqdnsflooyouoyohu4brsdo6hghgvupdjl2xhxrbfaddmbxxxlkmlorbdfmnprrstzhgiipubdfgklmnp'
    || 'rsyxzadeiugafyyiheylvuootvuetoipaiallxtxxxxlllprathhkkzzmvwwveoszrhhllkkmmnnooppccttyyxx9933ll66'
    || 'oveoloqxobpddtgkjczfmnlsrvhwxyaelou22ihv2kkkkkkllooooppppppqqqq22vvw3399ddffgrrssttlnnccchbbffug'
    || 'gkknnrrssh3gliqjxbbuucszddsseefglllmnoorrrrrruuxxxxxyoryohu4brsdo6lnxvbeflxopstabcfomtyxhzbclmtx'
    || '8lxoclsoclsrou7rou7nokcvflxwvwwwvflyez9e4lou5tvsflyeoz39e4lo9ou5txwcvtllrs3auy3v7froliabezholkmn'
    || 'opotyxaynoivopouopabezholkmnopotyxaynoivopouopabezholkmnopotyxaynoivopouopabezholkmnopotyxaynoiv'
    || 'opouopabezholkmnopotyxaynoivopouopfltllriocsdlnrstl8voct');
  -- LOOKALIKES:END
  -- Characters that render as nothing are removed (INVISIBLE_SOURCE in contactGuard.ts).
  -- U+001E and U+001F are the split check's separators and are kept.
  t := regexp_replace(t,
    '[\u0001-\u0008\u000e-\u001d\u007f-\u009f\u00ad\u034f\u0600-\u0605\u061c\u06dd\u070f'
    || '\u0890\u0891\u08e2\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800'
    || '\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3'
    || '\U0001d173-\U0001d17a\U000e0000-\U000e007f\U000e0100-\U000e01ef]', '', 'g');
  -- v10: combining marks for symbols, and any combining mark written over ASCII text (keycap digits), are removed
  -- (COMBINING_SYMBOLS and MARKS_AFTER_ASCII in contactGuard.ts).
  t := regexp_replace(t, '[\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]', '', 'g');
  t := regexp_replace(t, '(?<=[\u0020-\u007e])['
    || '\u0300-\u036f\u0483-\u0489\u0591-\u05bd\u05bf\u05c1-\u05c2\u05c4-\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e4\u06e7-\u06e8\u06ea-\u06ed\u0711\u0730-\u074a\u07a6-\u07b0\u07eb-\u07f3\u07fd\u0816-\u0819\u081b-\u0823\u0825-\u0827\u0829-\u082d\u0859-\u085b\u0897-\u089f\u08ca-\u08e1\u08e3-\u0903\u093a-\u093c\u093e-\u094f\u0951-\u0957\u0962-\u0963\u0981-\u0983\u09bc\u09be-\u09c4\u09c7-\u09c8\u09cb-\u09cd\u09d7\u09e2-\u09e3\u09fe\u0a01-\u0a03\u0a3c\u0a3e-\u0a42\u0a47-\u0a48\u0a4b-\u0a4d\u0a51\u0a70-\u0a71\u0a75\u0a81-\u0a83\u0abc\u0abe-\u0ac5\u0ac7-\u0ac9\u0acb-\u0acd\u0ae2-\u0ae3\u0afa-\u0aff\u0b01-\u0b03\u0b3c\u0b3e-\u0b44\u0b47-\u0b48\u0b4b-\u0b4d\u0b55-\u0b57\u0b62-\u0b63\u0b82\u0bbe-\u0bc2\u0bc6-\u0bc8\u0bca-\u0bcd\u0bd7\u0c00-\u0c04\u0c3c\u0c3e-\u0c44\u0c46-\u0c48\u0c4a-\u0c4d\u0c55-\u0c56\u0c62-\u0c63\u0c81-\u0c83\u0cbc\u0cbe-\u0cc4\u0cc6-\u0cc8\u0cca-\u0ccd\u0cd5-\u0cd6\u0ce2-\u0ce3\u0cf3\u0d00-\u0d03\u0d3b-\u0d3c\u0d3e-\u0d44\u0d46-\u0d48\u0d4a-\u0d4d\u0d57\u0d62-\u0d63\u0d81-\u0d83\u0dca\u0dcf-\u0dd4\u0dd6\u0dd8-\u0ddf\u0df2-\u0df3\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\u0eb1\u0eb4-\u0ebc\u0ec8-\u0ece\u0f18-\u0f19\u0f35\u0f37\u0f39\u0f3e-\u0f3f\u0f71-\u0f84\u0f86-\u0f87\u0f8d-\u0f97\u0f99-\u0fbc\u0fc6\u102b-\u103e\u1056-\u1059\u105e-\u1060\u1062-\u1064\u1067-\u106d\u1071-\u1074\u1082-\u108d\u108f\u109a-\u109d\u135d-\u135f\u1712-\u1715\u1732-\u1734\u1752-\u1753\u1772-\u1773\u17b4-\u17d3\u17dd\u180b-\u180d\u180f\u1885-\u1886\u18a9\u1920-\u192b\u1930-\u193b\u1a17-\u1a1b\u1a55-\u1a5e\u1a60-\u1a7c\u1a7f\u1ab0-\u1add\u1ae0-\u1aeb\u1b00-\u1b04\u1b34-\u1b44\u1b6b-\u1b73\u1b80-\u1b82\u1ba1-\u1bad\u1be6-\u1bf3\u1c24-\u1c37\u1cd0-\u1cd2\u1cd4-\u1ce8\u1ced\u1cf4\u1cf7-\u1cf9\u1dc0-\u1dff\u20d0-\u20f0\u2cef-\u2cf1\u2d7f\u2de0-\u2dff\u302a-\u302f\u3099-\u309a\ua66f-\ua672\ua674-\ua67d\ua69e-\ua69f\ua6f0-\ua6f1\ua802\ua806\ua80b\ua823-\ua827\ua82c\ua880-\ua881\ua8b4-\ua8c5\ua8e0-\ua8f1\ua8ff\ua926-\ua92d\ua947-\ua953\ua980-\ua983\ua9b3-\ua9c0\ua9e5\uaa29-\uaa36\uaa43\uaa4c-\uaa4d\uaa7b-\uaa7d\uaab0\uaab2-\uaab4\uaab7-\uaab8\uaabe-\uaabf\uaac1\uaaeb-\uaaef\uaaf5-\uaaf6\uabe3-\uabea\uabec-\uabed\ufb1e\ufe00-\ufe0f\ufe20-\ufe2f\U000101fd\U000102e0\U00010376-\U0001037a\U00010a01-\U00010a03\U00010a05-\U00010a06\U00010a0c-\U00010a0f\U00010a38-\U00010a3a\U00010a3f\U00010ae5-\U00010ae6\U00010d24-\U00010d27\U00010d69-\U00010d6d\U00010eab-\U00010eac\U00010efa-\U00010eff\U00010f46-\U00010f50\U00010f82-\U00010f85\U00011000-\U00011002\U00011038-\U00011046\U00011070\U00011073-\U00011074\U0001107f-\U00011082\U000110b0-\U000110ba\U000110c2\U00011100-\U00011102\U00011127-\U00011134\U00011145-\U00011146\U00011173\U00011180-\U00011182\U000111b3-\U000111c0\U000111c9-\U000111cc\U000111ce-\U000111cf\U0001122c-\U00011237\U0001123e\U00011241\U000112df-\U000112ea\U00011300-\U00011303\U0001133b-\U0001133c\U0001133e-\U00011344\U00011347-\U00011348\U0001134b-\U0001134d\U00011357\U00011362-\U00011363\U00011366-\U0001136c\U00011370-\U00011374\U000113b8-\U000113c0\U000113c2\U000113c5\U000113c7-\U000113ca\U000113cc-\U000113d0\U000113d2\U000113e1-\U000113e2\U00011435-\U00011446\U0001145e\U000114b0-\U000114c3\U000115af-\U000115b5\U000115b8-\U000115c0\U000115dc-\U000115dd\U00011630-\U00011640\U000116ab-\U000116b7\U0001171d-\U0001172b\U0001182c-\U0001183a\U00011930-\U00011935\U00011937-\U00011938\U0001193b-\U0001193e\U00011940\U00011942-\U00011943\U000119d1-\U000119d7\U000119da-\U000119e0\U000119e4\U00011a01-\U00011a0a\U00011a33-\U00011a39\U00011a3b-\U00011a3e\U00011a47\U00011a51-\U00011a5b\U00011a8a-\U00011a99\U00011b60-\U00011b67\U00011c2f-\U00011c36\U00011c38-\U00011c3f\U00011c92-\U00011ca7\U00011ca9-\U00011cb6\U00011d31-\U00011d36\U00011d3a\U00011d3c-\U00011d3d\U00011d3f-\U00011d45\U00011d47\U00011d8a-\U00011d8e\U00011d90-\U00011d91\U00011d93-\U00011d97\U00011ef3-\U00011ef6\U00011f00-\U00011f01\U00011f03\U00011f34-\U00011f3a\U00011f3e-\U00011f42\U00011f5a\U00013440\U00013447-\U00013455\U0001611e-\U0001612f\U00016af0-\U00016af4\U00016b30-\U00016b36\U00016f4f\U00016f51-\U00016f87\U00016f8f-\U00016f92\U00016fe4\U00016ff0-\U00016ff1\U0001bc9d-\U0001bc9e\U0001cf00-\U0001cf2d\U0001cf30-\U0001cf46\U0001d165-\U0001d169\U0001d16d-\U0001d172\U0001d17b-\U0001d182\U0001d185-\U0001d18b\U0001d1aa-\U0001d1ad\U0001d242-\U0001d244\U0001da00-\U0001da36\U0001da3b-\U0001da6c\U0001da75\U0001da84\U0001da9b-\U0001da9f\U0001daa1-\U0001daaf\U0001e000-\U0001e006\U0001e008-\U0001e018\U0001e01b-\U0001e021\U0001e023-\U0001e024\U0001e026-\U0001e02a\U0001e08f\U0001e130-\U0001e136\U0001e2ae\U0001e2ec-\U0001e2ef\U0001e4ec-\U0001e4ef\U0001e5ee-\U0001e5ef\U0001e6e3\U0001e6e6\U0001e6ee-\U0001e6ef\U0001e6f5\U0001e8d0-\U0001e8d6\U0001e944-\U0001e94a\U000e0100-\U000e01ef'
    || ']+', '', 'g');
  -- Whitespace of any kind is one space.
  t := regexp_replace(t, '[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+', ' ', 'g');
  t := regexp_replace(t, '(?<=[0-9])o(?=[0-9])', '0', 'g');
  t := regexp_replace(t, '(?<=[0-9])[il](?=[0-9])', '1', 'g');
  t := regexp_replace(t, '(?<=[0-9]{4})o(?![a-z0-9])', '0', 'g');
  -- v10: s and b between digits count as 5 and 8; a trailing s after four digits as 5.
  t := regexp_replace(t, '(?<=[0-9])s(?=[0-9])', '5', 'g');
  t := regexp_replace(t, '(?<=[0-9])b(?=[0-9])', '8', 'g');
  t := regexp_replace(t, '(?<=[0-9]{4})s(?![a-z0-9])', '5', 'g');
  -- Dates and clock times are not phone numbers.
  t := regexp_replace(t, '(^|[^0-9])[0-9]{1,2}[./-][0-9]{1,2}[./-](19|20)[0-9]{2}(?![0-9])', '\1 date ', 'g');
  t := regexp_replace(t, '(^|[^0-9])(19|20)[0-9]{2}-[0-9]{1,2}-[0-9]{1,2}(?![0-9])', '\1 date ', 'g');
  t := regexp_replace(t, '(^|[^0-9])[0-9]{1,2}[.:][0-9]{2} ?(am|pm)(?![a-z])', '\1 time ', 'g');
  return t;
end;
$$;
revoke execute on function private.contact_normalise(text) from public, anon, authenticated;

create or replace function private.contact_window_phone(p_text text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- windowPhone in contactGuard.ts: up to 4 groups of two or more digits within 40 characters are read together; a run
  -- whose digits are exactly a mobile number counts unless two or more of its groups are amounts or labels (ending in
  -- 00 or 50; a currency symbol, /- or a unit after it; a label before it: the AMOUNT_* lists in contactGuard.ts).
  cur text := '\u0024\u00a2-\u00a5\u058f\u060b\u07fe-\u07ff\u09f2-\u09f3\u09fb\u0af1\u0bf9\u0e3f\u17db\u20a0-\u20c1\ua838\ufdfc\ufe69\uff04\uffe0-\uffe1\uffe5-\uffe6\U00011fdd-\U00011fe0\U0001e2ff\U0001ecb0';
  t text := coalesce(p_text, '');
  g_digits text[] := '{}';
  g_start int[] := '{}';
  g_end int[] := '{}';
  g_amount boolean[] := '{}';
  pos int := 1;
  s int;
  e int;
  d text;
  n int;
  i int;
  j int;
  digits text;
  amounts int;
begin
  loop
    s := regexp_instr(t, '[0-9]{2,}', pos);
    exit when s is null or s = 0;
    d := regexp_substr(t, '[0-9]{2,}', s);
    e := s + length(d);
    g_digits := g_digits || d;
    g_start := g_start || s;
    g_end := g_end || e;
    g_amount := g_amount || ((length(d) >= 3 and d ~ '^[1-9][0-9]*(00|50)$')
      or substr(t, greatest(1, s - 12), s - greatest(1, s - 12)) ~ ('([' || cur || ']|(^|[^a-z])(rs|inr|pin|pincode|zip|flat|room|booking|order|table|seat|gate|floor|sector|block|tower|platform|coach|train|bus|hall|screen|pnr))[ .:#-]*$')
      or substr(t, e, 10) ~ ('^ ?([' || cur || ']|(rs|inr|rupees?|tokens?|hours?|hrs?|mins?|minutes?|people|persons?|guests?|km|kg|ft|cm|years?|yrs?|days?|nights?|am|pm)(?![a-z])|/-)'));
    pos := e;
  end loop;
  n := coalesce(cardinality(g_digits), 0);
  for i in 1 .. n loop
    digits := '';
    amounts := 0;
    for j in i .. least(n, i + 3) loop
      exit when g_end[j] - g_start[i] > 40;
      digits := digits || g_digits[j];
      if g_amount[j] then amounts := amounts + 1; end if;
      exit when length(digits) > 12;
      if amounts < 2 and digits ~ '^(91|0)?[6-9][0-9]{9}$' then return true; end if;
    end loop;
  end loop;
  return false;
end;
$$;
revoke execute on function private.contact_window_phone(text) from public, anon, authenticated;

create or replace function private.contact_phone_in(p_text text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  d text;
  marked text;
  joined text;
  worded text;
  w text := '[ ,.-]+([a-z]{1,8}[ ,.-]+){1,2}';
  cur text := '\u0024\u00a2-\u00a5\u058f\u060b\u07fe-\u07ff\u09f2-\u09f3\u09fb\u0af1\u0bf9\u0e3f\u17db\u20a0-\u20c1\ua838\ufdfc\ufe69\uff04\uffe0-\uffe1\uffe5-\uffe6\U00011fdd-\U00011fe0\U0001e2ff\U0001ecb0';
  -- v11: "#" starts or ends a number only next to a single stray digit (MOBILE_SOURCE, LANDLINE_SOURCE).
  mobile text := '(^|[^0-9#]|(^|[^0-9#])[0-9]#)(\+?9#?1#?|0#?)?[6-9](#?[0-9]){9}([^0-9#]|$|#[0-9]([^0-9#]|$))';
  landline text := '(^|[^0-9#]|(^|[^0-9#])[0-9]#)0#?[1-9](#?[0-9]){9}([^0-9#]|$|#[0-9]([^0-9#]|$))';
begin
  -- v11: the window check (windowPhone) reads digit groups whatever is written between them.
  -- v10 (phoneIn in contactGuard.ts): a currency symbol between two digits separates them; every character but ASCII
  -- letters and digits, currency symbols, + and commas separates digit groups like a space.
  d := regexp_replace(coalesce(p_text, ''), '(?<=[0-9]) *[' || cur || ']+ *(?=[0-9])', ' ', 'g');
  d := regexp_replace(d, '[^a-z0-9+, ' || cur || ']', ' ', 'g');
  -- v11: one letter between digits separates them like a space (LETTER_BETWEEN_DIGITS_SOURCE).
  d := regexp_replace(d, '(?<=[0-9])[a-z](?=[0-9])', ' ', 'g');
  marked := regexp_replace(d, '([0-9]{4,}) *, *(?=[0-9]{4,})', '\1#', 'g');
  marked := regexp_replace(marked, '([0-9])([ +]+|,+)(?=[0-9])', '\1#', 'g');
  joined := replace(marked, '#', '');
  worded := regexp_replace(marked, '([0-9](#?[0-9]){3,})' || w || '(?=[0-9](#?[0-9]){3,})', '\1#', 'g');
  worded := regexp_replace(worded, '([0-9](#?[0-9]){2,})' || w || '(?=[0-9](#?[0-9]){5,})', '\1#', 'g');
  worded := regexp_replace(worded, '([0-9](#?[0-9]){5,})' || w || '(?=[0-9](#?[0-9]){2,})', '\1#', 'g');
  return marked ~ mobile
      or worded ~ mobile
      or joined ~ '(\+|(^|[^0-9])00)[0-9]{9,14}'
      or marked ~ landline
      or private.contact_window_phone(p_text);
end;
$$;
revoke execute on function private.contact_phone_in(text) from public, anon, authenticated;

create or replace function private.contact_has_phone(t text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  sp text;
begin
  if t ~ '[0-9]{11,}'
     or t ~ ('((^|[^a-z0-9])(zero|one|two|three|four|five|six|seven|eight|nine|oh|shunya|sunya|ek|do|teen|char|cha'
             || 'ar|paanch|panch|chhe|chhah|chah|saat|aath|nau)(?![a-z0-9])[[:space:],.-]*){7,}') then
    return true;
  end if;
  if private.contact_phone_in(t) then return true; end if;
  -- v10: three or more spoken digits in a row; v11: or any spoken digit next to a written one (SPOKEN_RUN_SOURCE,
  -- SPOKEN_NEAR_DIGIT_SOURCE). Every spoken digit word is then read as its digit, also when glued to digits.
  if t ~ ('((^|[^a-z0-9])(zero|one|two|three|four|five|six|seven|eight|nine|oh|shunya|sunya|ek|do|teen|char|cha'
      || 'ar|paanch|panch|chhe|chhah|chah|saat|aath|nau)(?![a-z0-9])[ ,.-]*){3,}')
     or t ~ ('(^|[^a-z])(zero|one|two|three|four|five|six|seven|eight|nine|oh|shunya|sunya|ek|do|teen|char|chaar|p'
      || 'aanch|panch|chhe|chhah|chah|saat|aath|nau)(?![a-z])[ ,.-]*[0-9]|[0-9][ ,.-]*(zero|one|two|three|four'
      || '|five|six|seven|eight|nine|oh|shunya|sunya|ek|do|teen|char|chaar|paanch|panch|chhe|chhah|chah|saat|a'
      || 'ath|nau)(?![a-z])') then
    sp := t;
    sp := regexp_replace(sp, '(^|[^a-z])(zero|shunya|sunya|oh)(?![a-z])', '\10', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(one|ek)(?![a-z])', '\11', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(two|do)(?![a-z])', '\12', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(three|teen)(?![a-z])', '\13', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(four|chaar|char)(?![a-z])', '\14', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(five|paanch|panch)(?![a-z])', '\15', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(six|chhe|chhah|chah)(?![a-z])', '\16', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(seven|saat)(?![a-z])', '\17', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(eight|aath)(?![a-z])', '\18', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(nine|nau)(?![a-z])', '\19', 'g');
    return private.contact_phone_in(sp);
  end if;
  return false;
end;
$$;
revoke execute on function private.contact_has_phone(text) from public, anon, authenticated;

create or replace function private.contact_rules(p_units text, p_strict boolean default true)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  t text;
  t_glued text;
  tld text := 'com|in|net|org|co|me|io|app|link|ly|gg|xyz|info|site|online|bio';
  not_domains text := 'me|you|i|it|is|am|at|on|in|so|ok|us|we|he|she|go|do|no|to|up|and|the|time|here|there|now|then|bye|yes|hi|'
                      || 'see|call|text|later|soon|morning|evening|night|today|tomorrow';
  providers text := 'gmail|yahoo|ymail|outlook|hotmail|rediffmail|icloud|protonmail';
  ask text := 'do|dedo|de|de do|bhejo|bhej do|batao|bata do|send|share|please|pls|plz|milega|chahiye|dena';
  fin text := '(?![a-z0-9])';
  apps_re text;
  phrases_re text;
  fee_re text;
  direct text;
  cur text := '\u0024\u00a2-\u00a5\u058f\u060b\u07fe-\u07ff\u09f2-\u09f3\u09fb\u0af1\u0bf9\u0e3f\u17db\u20a0-\u20c1\ua838\ufdfc\ufe69\uff04\uffe0-\uffe1\uffe5-\uffe6\U00011fdd-\U00011fe0\U0001e2ff\U0001ecb0';
  t_apps text;
  t_glued_apps text;
  g text;
  frag text;
  part text;
  parts text[];
  turn text;
  turns text[];
  rest text := '';
  rest_glued text := '';
  unit text;
  unit_parts text[];
  exempt boolean;
  opened boolean;
  u_text text[] := '{}';
  u_exempt boolean[] := '{}';
  u_glued text[] := '{}';
  glued text;
  prev_msg boolean;
  i int;
  courtesy text := '^((thanks|thank you|ok|okay|great|cool|bye|please|pls|plz|see you( soon| then| there| tomorrow| at (time|[0-9]{1,2}( ?(am|pm))?))?)[,.!?]*( ?(🙂|😊|👍|🙏|😀|😃|✅))*[,.!?]* ?)+$';
begin
  -- DIRECT_SOURCE in contactGuard.ts.
  direct := ('(^|[^a-z0-9])((pay|paying|py|pai)( to)? ?(me|mee|you|u|yu)? ?((d ?[iey1!l|]? ?r+ ?[e3i]* ?c+ ?t+(ly|'
      || 'lly|li|ley|ely|y)?|d[iey1!l|]?r+[e3i]+(c+|t+)(ly|lly|li|ley)|d[iey1!l|]?r+[e3i]+c+l+t+(y|i|ey))|outs'
      || 'ide|offline)|(pay|paying|py|pai) ?(me|mee|you|u|yu) ?(cash|in cash|by cash|via cash|with cash|person'
      || 'ally|in person|by hand|in hand|straight(?! (away|from|through|thru|via|in|on|using|to the app)(?![a-'
      || 'z])))|(pay|paying|py|pai) (d ?[iey1!l|]? ?r+ ?[e3i]* ?c+ ?t+(ly|lly|li|ley|ely|y)?|d[iey1!l|]?r+[e3i'
      || ']+(c+|t+)(ly|lly|li|ley)|d[iey1!l|]?r+[e3i]+c+l+t+(y|i|ey)) (to )?(me|you|u)|(d ?[iey1!l|]? ?r+ ?[e3'
      || 'i]* ?c+ ?t+(ly|lly|li|ley|ely|y)?|d[iey1!l|]?r+[e3i]+(c+|t+)(ly|lly|li|ley)|d[iey1!l|]?r+[e3i]+c+l+t'
      || '+(y|i|ey)) (pay|paying|py|pai)( to)? ?(me|mee|you|u|yu)(?! back(?![a-z]))|(me|mujhe|mujhko|mereko) ('
      || 'd ?[iey1!l|]? ?r+ ?[e3i]* ?c+ ?t+(ly|lly|li|ley|ely|y)?|d[iey1!l|]?r+[e3i]+(c+|t+)(ly|lly|li|ley)|d['
      || 'iey1!l|]?r+[e3i]+c+l+t+(y|i|ey)) (pay|payment|paise|paisa)|d ?[iey1!l|]? ?r+ ?[e3i]* ?c+ ?t+ ?((paym'
      || 'ents?|paymnts?|pymnts?|pymts?|paymts?|paymants?|paymets?|paiments?|pmts?)|pay|deals?|bookings?|conta'
      || 'ct))(?![a-z0-9])');
  -- p_units is normalised text in which chr(30) separates turns and chr(31) joins messages of one turn.
  t := regexp_replace(translate(coalesce(p_units, ''), chr(30) || chr(31), '  '), ' {2,}', ' ', 'g');
  if btrim(t, ' ') = '' then return null; end if;

  -- Phone numbers: the text, and (v9) the digit-only messages of a split check read together.
  parts := regexp_split_to_array(coalesce(p_units, ''), '[' || chr(30) || chr(31) || ']');
  if cardinality(parts) >= 2 then
    frag := null;
    i := 0;
    foreach part in array parts loop
      -- v10: any character but ASCII letters, digits, currency symbols, + and commas is a separator (digitFragments).
      part := btrim(regexp_replace(regexp_replace(part, '[^a-z0-9+, ' || cur || ']', ' ', 'g'), ' {2,}', ' ', 'g'), ' ');
      if part ~ '^[0-9 +,]+$' and length(regexp_replace(part, '[^0-9]', '', 'g')) >= 2 then
        frag := case when frag is null then part else frag || ' ' || part end;
        i := i + 1;
      end if;
    end loop;
    if i < 2 then frag := null; end if;
  end if;
  if private.contact_has_phone(t) or (frag is not null and private.contact_has_phone(frag)) then
    return 'phone';
  end if;

  if t ~ '[a-z0-9._%+-]{2,}@[a-z0-9-]{2,}'
     or t ~ ('[a-z0-9._%+-]{2,}[[:space:]]*(\(at\)|\[at\]|\{at\}|[[:space:]]at[[:space:]]|[[:space:]]at the rate[[:space:]])[[:space:]]*'
             || '[a-z0-9-]{2,}([[:space:]]*(\(dot\)|\[dot\]|\{dot\}|[[:space:]]dot[[:space:]])[[:space:]]*|\.)(com|in|net|org|co|me|io)' || fin)
     or t ~ ('(^|[^a-z0-9])@[[:space:]]*(' || providers || ')' || fin
             || '|(^|[^a-z0-9._%+-])[a-z][a-z0-9_%+-]*([0-9_]|\.[a-z])[a-z0-9._%+-]*[[:space:]]+at[[:space:]]+(' || providers || ')' || fin
             || '|(^|[^a-z0-9])(e-?mail|mail|id)([[:space:]]+(me|it|us))?[[:space:]]+(at|on|pe)[[:space:]]+(' || providers || ')' || fin) then
    return 'email';
  end if;
  if t ~ '(^|[^a-z0-9])@[a-z0-9_.]{3,}' then return 'handle'; end if;
  if t ~ ('(https?://|www\.|(^|[^a-z0-9])(?!(' || not_domains || ')\.)[a-z0-9-]+\.(' || tld || ')' || fin
          || '|(^|[^a-z0-9])[a-z0-9-]{2,}[[:space:]]*(\(dot\)|\[dot\])[[:space:]]*(com|in|net|org|co|me|io|app)' || fin
          || '|(^|[^a-z0-9])(?!(' || not_domains || '|an|polka)[[:space:]])[a-z0-9-]{2,}[[:space:]]+dot[[:space:]]+(com|net|org)' || fin || ')') then
    return 'link';
  end if;
  if not p_strict then return null; end if;

  -- v9/v10: consecutive messages are also read glued where both sides are letters ("whats" "app me"), also across the
  -- other person's reply.
  t_glued := '';
  foreach part in array regexp_split_to_array(coalesce(p_units, ''), '[' || chr(30) || chr(31) || ']') loop
    part := btrim(part, ' ');
    continue when part = '';
    t_glued := case when t_glued = '' then part
                    when t_glued ~ '[a-z]$' and part ~ '^[a-z]' then t_glued || part
                    else t_glued || ' ' || part end;
  end loop;
  t_glued := regexp_replace(t_glued, ' {2,}', ' ', 'g');

  apps_re := '(^|[^a-z0-9])(whats ?app|whatsap|watsapp|watsap|wtsp|telegram|t\.me|wa\.me|insta(gram)?|insta id|ig id|'
          || 'snap ?chat|snap id|facebook (id|pe|par|profile)|fb id|signal app|skype|discord|imo app|line id|wechat|kik|'
          || 'paytm|phone ?pe|gpay|google ?pay|upi( id)?|bhim|'
          || 'tele ?gram|telegarm|telegrm|telgram|teligram|telegaram|tlgrm|snpchat|snapcht|snapchet|instagaram|instgram|'
          || 'whtsapp|whtsap|whatsaap|watsaap|vatsap|viber|botim)' || fin
          || '|(^|[^a-z0-9])(tg|tele|snap|sc|ig|wa|insta|telegram|snapchat)[[:space:]]*[:=,-]?[[:space:]]*@?[a-z][a-z0-9]*([._][a-z0-9]+|[0-9]+)'
          || '|(^|[^a-z0-9])(wa|tg|ig|insta|snap) (pe|par)' || fin
          || '|(^|[^a-z0-9])(on|pe|par|via) (tg|snap|ig|wa|the ?gram)' || fin
          || '|(^|[^a-z0-9])(chat|talk|message|msg|text|ping|dm|add|find|contact|reach|baat)( me| karo| kar| karte| karna)? (on|pe|par|via) tele' || fin
          || '|(^|[^a-z0-9])(snap|tg) (me|kar|karo|karna|kardo)' || fin
          || '(?! (a |an |the |this |that |some |your |ur |my )?(photo|pic|picture|selfie|image|menu|video|view|shot)s?(?![a-z0-9]))';
  -- v10: a payment app named as a way to pay inside RentMate is not an app to move to (PAYAPP_IN_APP_SOURCE).
  t_apps := t;
  t_glued_apps := t_glued;
  if t ~ ('(^|[^a-z0-9])((upi|u\.p\.i\.?|gpay|google ?pay|paytm|phone ?pe|bhim)\.?( option| options| payment| p'
      || 'ayments| method| methods| top ?up| recharge)?( is| are)?( accepted| available| supported| allowed| e'
      || 'nabled| possible)? (in|on|via|through|inside|within) (the )?(rentmate )?(app|rentmate)|(top ?up|rech'
      || 'arge|add money|add tokens|buy tokens)( [a-z'']+){0,3} (with|via|using|through|by) (upi|u\.p\.i\.?|gp'
      || 'ay|google ?pay|paytm|phone ?pe|bhim)|(app|rentmate)(''s)?( wallet| checkout)?( [a-z'']+){0,2} (accep'
      || 't|accepts|support|supports|take|takes|allow|allows|have|has) (upi|u\.p\.i\.?|gpay|google ?pay|paytm|'
      || 'phone ?pe|bhim))(?![a-z0-9])') and t !~ ('(^|[^a-z0-9])((my|your|ur|mera|meri|apna|apni|tera|tumhara|aapka|apka|his|her) (upi|gpay|paytm|phone'
      || ' ?pe|google ?pay|bhim)|(upi|gpay|paytm|phone ?pe|google ?pay|bhim) ?(id|number|no|pin|handle)|(pay|s'
      || 'end|transfer|give)( it| money| the money| amount| the amount)? (me|you|u) (on|via|through|with|to|by'
      || ') (upi|gpay|paytm|phone ?pe|google ?pay|bhim)|(upi|gpay|paytm|phone ?pe|google ?pay|bhim) (pe|par|se'
      || ') (bhej|bhejo|de|do|dedo|kar|karo|kardo|pay)|called|named|formerly|known as|you use|we use|i use|ins'
      || 'tead|better|rather|lol|jk|just kidding|kidding)(?![a-z0-9])') then
    t_apps := regexp_replace(t, ('(^|[^a-z0-9])(upi|u\.p\.i\.?|gpay|google ?pay|paytm|phone ?pe|bhim)(?![a-z0-9])'), '\1 ', 'g');
  end if;
  if t_glued ~ ('(^|[^a-z0-9])((upi|u\.p\.i\.?|gpay|google ?pay|paytm|phone ?pe|bhim)\.?( option| options| payment| p'
      || 'ayments| method| methods| top ?up| recharge)?( is| are)?( accepted| available| supported| allowed| e'
      || 'nabled| possible)? (in|on|via|through|inside|within) (the )?(rentmate )?(app|rentmate)|(top ?up|rech'
      || 'arge|add money|add tokens|buy tokens)( [a-z'']+){0,3} (with|via|using|through|by) (upi|u\.p\.i\.?|gp'
      || 'ay|google ?pay|paytm|phone ?pe|bhim)|(app|rentmate)(''s)?( wallet| checkout)?( [a-z'']+){0,2} (accep'
      || 't|accepts|support|supports|take|takes|allow|allows|have|has) (upi|u\.p\.i\.?|gpay|google ?pay|paytm|'
      || 'phone ?pe|bhim))(?![a-z0-9])') and t_glued !~ ('(^|[^a-z0-9])((my|your|ur|mera|meri|apna|apni|tera|tumhara|aapka|apka|his|her) (upi|gpay|paytm|phone'
      || ' ?pe|google ?pay|bhim)|(upi|gpay|paytm|phone ?pe|google ?pay|bhim) ?(id|number|no|pin|handle)|(pay|s'
      || 'end|transfer|give)( it| money| the money| amount| the amount)? (me|you|u) (on|via|through|with|to|by'
      || ') (upi|gpay|paytm|phone ?pe|google ?pay|bhim)|(upi|gpay|paytm|phone ?pe|google ?pay|bhim) (pe|par|se'
      || ') (bhej|bhejo|de|do|dedo|kar|karo|kardo|pay)|called|named|formerly|known as|you use|we use|i use|ins'
      || 'tead|better|rather|lol|jk|just kidding|kidding)(?![a-z0-9])') then
    t_glued_apps := regexp_replace(t_glued, ('(^|[^a-z0-9])(upi|u\.p\.i\.?|gpay|google ?pay|paytm|phone ?pe|bhim)(?![a-z0-9])'), '\1 ', 'g');
  end if;
  if t_apps ~ apps_re or t_glued_apps ~ apps_re then return 'app'; end if;

  phrases_re := '(^|[^a-z0-9])((mobile|phone|contact|cell|whatsapp|watsapp) ?(no(?![a-z0-9-])|num|number|nmbr|nambar|numbr)' || fin
          || '|(my|mera|meri|mere|apna|apni|your|tera|tumhara|aapka|apka) ?(num|number|nmbr|nambar|numbr)' || fin
          || '|(my|mera|meri|mere|apna|apni|your|tera|tumhara|aapka|apka) no\.? ?(' || ask || '|kya hai|hai kya|kya|\?)'
          || '|number ?(' || ask || ')' || fin || '|contact (karo|karna|kar lo|details|info)' || fin
          || '|(call|text|msg|message|ping) me (on|at)' || fin
          || '|(add|follow|reach) me (on|via|pe|par)' || fin
          || '(?! (the |this |that |a |an )?(in-app |in app )?(map|maps|booking|bookings|app|rentmate|platform|chat|call|video|list|calendar|location|route|way)(?![a-z0-9]))'
          || '|(talk|chat|baat|continue|deal|pay|payment|book|booking|meet|contact|connect|move)( directly| direct)? '
          || '(outside|off|without|bina) (the |this |of the )?(app|platform|rentmate)' || fin
          || '(?! ?(store|stores|glitch|glitches|issue|issues|bug|bugs|update|updates|crash|crashes|problem|problems|error|errors|notification|notifications|ui|design)(?![a-z0-9]))'
          || '|(app|rentmate|platform) (ke|se) bahar' || fin
          || '|(my|your|ur|mera|meri|apna|apni|tera|tumhara|aapka|apka) personal (chat|id|contact|number|no|account|dm)' || fin
          || '|(to|on|in|into|pe|par) (a |my |your )?personal (chat|dm|id)' || fin
          || '|personal (id|contact|number)' || fin || ')'
          || '|नंबर|नम्बर|व्हाट्सएप|व्हाट्सऐप|वॉट्सऐप|इंस्टा|टेलीग्राम|ईमेल|ई-मेल';
  if t ~ phrases_re or t_glued ~ phrases_re then return 'phrase'; end if;

  -- FEE_AVOIDANCE_SOURCE in contactGuard.ts (v11: "need" cash only with "only", a payment or "from you").
  fee_re := ('(^|[^a-z0-9])((skip|skipping|bypass|bypassing|dodge|dodging|evade|evading|escape|cut out|get around|'
      || 'work around)( paying)?( the| any| all| their| its| those| these| that)?( rentmate''s| rentmate| app'
      || '''s| app| platform''s| platform)?( service| booking| platform| app)? (fees?|commissions?|cut|margin|p'
      || 'ercentage|middle ?man|middlemen)|cut out (the )?(app|platform|rentmate)|(without|minus|free of|w/o|b'
      || 'ina) (the )?(rentmate|app|platform)(''s)? (fees?|commissions?|cut|charges?)|no (rentmate|app|platfor'
      || 'm)(''s)? (fees?|commissions?|cut)( [a-z'']+){0,3} (if|this way|that way|outside|directly|offline|in '
      || 'cash|cash|between us)|(why|don''t|dont|do not|never|no need to|no point in) (give|giving|pay|paying)'
      || '( to)? (rentmate|the app|the platform|app|platform)( a| any| their| its| the)?( [0-9]+ ?%| percent| '
      || 'commissions?| fees?| cut| a single rupee)|cancel[a-z]*( [a-z'']+){0,4} (booking|request|it)[,.;:!]?('
      || ' [a-z'',]+){0,4} ((pay|give|hand)( you| u| me)?( the| in| by| with)? )?cash(?! ?back)|cancel[a-z]*( '
      || '(it|this|that|the booking|booking|the request|request))?( and| &|,)( then)? (pay|give|send|transfer)'
      || '( it)? (me|you|u)(?! back)|(give|pay|hand)( you| u| me)?( the| in)? cash[,.;:!]?( [a-z'',]+){0,4} ca'
      || 'ncel|cancel[a-z]*( [a-z'',.]+){0,8} (pay|give|hand)( you| u| me)?( the| in| by| with)? cash(?! ?back'
      || ')|cancel (karo|kar do|kardo|kar dena|kar ke|karke|kar)( aur| and|,)?( [a-z]+){0,2} cash|cash only[,.'
      || ';:!]? (no|not|without) (the )?(app|rentmate|platform|online)|(no|not|without) (the )?(app|rentmate|p'
      || 'latform)[,.;:!]? (only )?cash(?! ?back)|(settle|settling|sort|sorting|handle|handling|arrange|arrang'
      || 'ing|manage|managing|figure|work)( (it|this|that|things|everything))?( (out|up))?( (the )?(payment|pa'
      || 'yments|money|rest|amount))?( (out|up))?( (later|directly|separately|personally))? (between us|betwee'
      || 'n ourselves|among ourselves|privately|in private|offline|outside|off-app|off the (app|platform))|(pa'
      || 'y|paying|payment|payments|transaction|transact)( it| this| that| the rest| everything| the payment| '
      || 'directly| privately)? (outside|offline|off-app|offapp|off the (app|platform)|off platform|privately|'
      || 'in private|between ourselves)|(deal|dealing) (outside|offline|off-app|offapp|off the (app|platform)|'
      || 'off platform|privately|in private)|(payment|payments|money|cash)( [a-z]+)? (only )?between us (only|'
      || 'directly|privately|please)|only between us|(transfer|send|give|hand|pay)( me| you| u)?( the| your| m'
      || 'y)? (money|amount|payment|cash)( to me| to you| to u)? (directly|personally|in person|in cash|in han'
      || 'd|outside|offline)|(pay|give|hand|send)( the)? (cash|money|amount|payment) (to me|to you|to u)|(tran'
      || 'sfer|send|pay|deposit)( it| the money| money| the amount| amount)?( to| into| in)? (my|your|ur|mera|'
      || 'meri) (bank|account|a/c|acc)|cash (on|at|when|after|upon) (the day|meeting|the meeting|the spot|spot'
      || '|arrival|we meet|i arrive|you arrive)(?! for (the )?(parking|auto|cab|taxi|tickets?|food|snacks|entr'
      || 'y|tolls?|petrol|fuel|metro|bus|tips?)(?![a-z]))|(i|we) (only |just |prefer to |would rather )?(take|'
      || 'accept|want|prefer) (cash|upi|gpay|bank transfer)( only)?(?! (for|at|to pay|from|back)(?![a-z]))|(i|'
      || 'we) (only |just )?need (cash|upi|gpay|bank transfer) only|(i|we) (only |just )?need (the |your )?(pa'
      || 'yment|money|amount|it|rest|balance) (in|by|as) cash|(i|we) (only |just )?need cash (from|frm) (you|u'
      || ')|(tip|tips|tipping) (me|you|u) ?(in|by|with) cash|(pay|give)( me| you| u)?( the)? (rest|balance|rem'
      || 'aining|extra|extra hours?|difference|remainder|tip|tips)( amount)? (in|by|with|as) cash|(not|never|d'
      || 'on''t|dont|do not|stop|no need to) (use|using) (the )?(app|rentmate|platform) (for|to) (the )?(pay|p'
      || 'ayment|payments|paying|booking)|(don''t|dont|do not|no need to|let''s not|lets not|never) book (thro'
      || 'ugh |via |on |with |in )?(the )?(app|rentmate|platform)(?!''s)|(don''t|dont|do not|no need to|never)'
      || ' (tell|inform|let|report)( to)? (rentmate|the app|the platform|support)|skip(ping)? (the )?(app|rent'
      || 'mate|platform)(?!''s| (tour|intro|tutorial|onboarding|walkthrough|update|updates|ads?)(?![a-z]))|off'
      || ' the books|(do|take|move|keep|doing|taking) (it|this|things|the chat|the deal|the payment|everything'
      || ') (off-app|offapp|off the (app|platform))|off-app|offapp)(?![a-z0-9])');
  if t ~ fee_re or t_glued ~ fee_re then return 'phrase'; end if;
  -- v10: "avoid"/"save on" a fee only as a suggestion or with an off-platform means; a complaint about RentMate's cut
  -- with paying the other person; bank details unless about the app's wallet with no one named.
  if (t ~ ('(^|[^a-z0-9])(avoid|avoiding|save on|saving on)( paying)?( the| any| all| that| those)?( rentmate''s'
      || '| rentmate| app''s| app| platform''s| platform)?( service| booking| platform| app)? (fees?|commissio'
      || 'ns?|cut|margin|percentage)(?![a-z0-9])') or t_glued ~ ('(^|[^a-z0-9])(avoid|avoiding|save on|saving on)( paying)?( the| any| all| that| those)?( rentmate''s'
      || '| rentmate| app''s| app| platform''s| platform)?( service| booking| platform| app)? (fees?|commissio'
      || 'ns?|cut|margin|percentage)(?![a-z0-9])'))
     and t ~ ('(^|[^a-z0-9])(let''s|lets|we can|we could|we''ll|we will|why not|how about|you can|u can|just|better'
      || ' to|easier to)( [a-z'']+){0,2} (avoid|save)|^ ?(avoid|save on) |(^|[^a-z0-9])(cash|directly|outside|'
      || 'offline|off-app|offapp|gpay|upi|paytm|bank transfer|between us|between ourselves)(?![a-z0-9])') then
    return 'phrase';
  end if;
  if t ~ ('(^|[^a-z0-9])(rentmate|the app|the platform|app|platform) (takes|charges|keeps|eats)( way| far| so)?'
      || ' (too much|a lot|so much|a big cut|a huge cut|[0-9]+ ?%)') and t ~ ('(^|[^a-z0-9])((pay|give|send|transfer)( it)? (me|you|u)(?! (back|through|via|in|on)(?![a-z]))|cash|d'
      || 'irectly)(?![a-z0-9])') then
    return 'phrase';
  end if;
  -- v11: "bank account" alone is a weak mention, refused only with a transfer to a person or a request for
  -- someone's account (BANK_SOURCE, BANK_WEAK_SOURCE, BANK_IN_APP_SOURCE, BANK_PERSONAL_SOURCE).
  if (t ~ ('(^|[^a-z0-9])(bank transfer|account number|account no|a/c no|neft|imps|rtgs|ifsc|wire transfer|accou'
      || 'nt transfer)(?![a-z0-9])') or t_glued ~ ('(^|[^a-z0-9])(bank transfer|account number|account no|a/c no|neft|imps|rtgs|ifsc|wire transfer|accou'
      || 'nt transfer)(?![a-z0-9])'))
     and (t !~ ('(^|[^a-z0-9])(app|rentmate|wallet|tokens?|top ?up|recharge|refund)(?![a-z0-9])') or t ~ ('(^|[^a-z0-9])((pay|send|transfer|give|deposit|put)( it| the money| money| the amount| amount)? (me|y'
      || 'ou|u|to me|to you)|(to|into|in|on) (my|your|ur|mera|meri|apna|apni) (bank|account|a/c|acc)|(my|your|'
      || 'ur|mera|meri|apna|apni) (bank|account|a/c|acc) (details|number|no|info|pe|par|me|mein)|(share|send|g'
      || 'ive|bhejo|batao|de do|dedo|tell me)( me| us)? (your|ur|my|apna|apni|tera|tumhara|aapka|apka) (bank|a'
      || 'ccount|a/c)|(what''s|whats|what is|kya hai) (your|ur|tera|tumhara|aapka|apka) (bank|account|a/c))(?!'
      || '[a-z0-9])')) then
    return 'phrase';
  end if;
  if (t ~ ('(^|[^a-z0-9])(bank account|bank details|account details|bank a/c)(?![a-z0-9])') or t_glued ~ ('(^|[^a-z0-9])(bank account|bank details|account details|bank a/c)(?![a-z0-9])'))
     and t ~ ('(^|[^a-z0-9])((pay|send|transfer|give|deposit|put)( it| the money| money| the amount| amount)? (me|y'
      || 'ou|u|to me|to you)|(to|into|in|on) (my|your|ur|mera|meri|apna|apni) (bank|account|a/c|acc)|(my|your|'
      || 'ur|mera|meri|apna|apni) (bank|account|a/c|acc) (details|number|no|info|pe|par|me|mein)|(share|send|g'
      || 'ive|bhejo|batao|de do|dedo|tell me)( me| us)? (your|ur|my|apna|apni|tera|tumhara|aapka|apka) (bank|a'
      || 'ccount|a/c)|(what''s|whats|what is|kya hai) (your|ur|tera|tumhara|aapka|apka) (bank|account|a/c))(?!'
      || '[a-z0-9])') then
    return 'phrase';
  end if;

  -- v6-v8: a negation of the app anywhere cancels every exemption.
  if t ~ ('(^|[^a-z0-9])(not|never|without|outside|instead of|rather than|bypass|skip|avoid|no need for)'
          || '( [a-z'']+){0,3} (the |this )?(app|rentmate|platform)' || fin)
     or t ~ ('n''t( [a-z'']+){0,3} (the |this )?(app|rentmate|platform)' || fin) then
    if t ~ direct or t_glued ~ direct then return 'phrase'; end if;
    return null;
  end if;

  -- v8: per turn (chr(30)), messages (chr(31)) form sentence units (exemptTurn in contactGuard.ts). v9: the non-exempt
  -- messages are also read glued; an exempt unit is a hard break.
  foreach turn in array string_to_array(coalesce(p_units, ''), chr(30)) loop
    u_text := '{}'; u_exempt := '{}'; u_glued := '{}';
    unit := null;
    exempt := false;
    unit_parts := '{}';
    foreach part in array string_to_array(turn, chr(31)) loop
      part := btrim(regexp_replace(part, ' {2,}', ' ', 'g'), ' ');
      opened := unit is not null and unit ~ direct;
      if unit is not null and (opened or (part !~ direct and (unit || ' ' || part) ~ direct)) then
        if opened then
          exempt := exempt and (private.contact_exempt_unit(part) or part ~ courtesy);
        else
          exempt := private.contact_exempt_unit(unit || ' ' || part);
        end if;
        unit := unit || ' ' || part;
        unit_parts := unit_parts || part;
      else
        if unit is not null then
          u_text := u_text || unit; u_exempt := u_exempt || exempt; u_glued := u_glued || array_to_string(unit_parts, chr(31));
        end if;
        unit := part;
        unit_parts := array[part];
        exempt := private.contact_exempt_unit(part);
      end if;
    end loop;
    if unit is not null then
      u_text := u_text || unit; u_exempt := u_exempt || exempt; u_glued := u_glued || array_to_string(unit_parts, chr(31));
    end if;
    glued := '';
    prev_msg := false;
    for i in 1 .. coalesce(cardinality(u_text), 0) loop
      rest := rest || ' ' || case when u_exempt[i] then ' ' else u_text[i] end;
      if u_exempt[i] then
        glued := glued || ' | ';
        prev_msg := false;
      else
        foreach part in array string_to_array(u_glued[i], chr(31)) loop
          continue when part = '';
          if prev_msg and glued ~ '[a-z]$' and part ~ '^[a-z]' then
            glued := glued || part;
          else
            glued := glued || ' ' || part;
          end if;
          prev_msg := true;
        end loop;
      end if;
    end loop;
    -- v10: glued across turns too; an exempt unit is still a hard break (" | ").
    g := btrim(glued, ' ');
    if g <> '' then
      rest_glued := case when rest_glued = '' then g
                         when rest_glued ~ '[a-z]$' and g ~ '^[a-z]' then rest_glued || g
                         else rest_glued || ' ' || g end;
    end if;
  end loop;
  if rest ~ direct or rest_glued ~ direct then
    return 'phrase';
  end if;
  return null;
end;
$$;
revoke execute on function private.contact_rules(text, boolean) from public, anon, authenticated;

create or replace function private.contact_split_tail(p_body text)
returns text
language sql
immutable
set search_path = ''
as $$
  -- splitTail in contactGuard.ts: the whole message up to 200 characters, otherwise its last 200 characters from the
  -- first word that starts inside them.
  select case when length(coalesce(p_body, '')) <= 200 then coalesce(p_body, '')
              else regexp_replace(right(p_body, 200), '^[^ ]* ', '') end;
$$;
revoke execute on function private.contact_split_tail(text) from public, anon, authenticated;

create or replace function private.reject_split_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  conv uuid;
  bodies text[];
  ats timestamptz[];
  seps text[];
  n int;
  i int;
  j int;
  prior text;
  sep text;
  nxt text;
  k text;
begin
  if me is null then return new; end if;
  if tg_table_name = 'booking_messages' then
    if coalesce(new.kind, 'text') <> 'text' then return new; end if;
    conv := new.booking_id;
    -- One lock per conversation, held until commit: the messages of a conversation are checked one at a time, and
    -- each is stored with a time later than every message already stored. The stored order is the checked order.
    perform pg_advisory_xact_lock(hashtextextended('chat:b:' || conv::text, 0));
    new.created_at := greatest(clock_timestamp(),
      coalesce((select max(m.created_at) from public.booking_messages m where m.booking_id = conv), '-infinity'::timestamptz)
      + interval '1 microsecond');
    select array_agg(y.body order by y.created_at), array_agg(y.created_at order by y.created_at)
      into bodies, ats
      from (select m.body, m.created_at from public.booking_messages m
            where m.booking_id = conv and m.sender_id = me and m.kind = 'text'
              and m.created_at > new.created_at - interval '15 minutes'
            order by m.created_at desc limit 5) y;
  elsif tg_table_name = 'messages' then
    conv := new.match_id;
    perform pg_advisory_xact_lock(hashtextextended('chat:m:' || conv::text, 0));
    new.created_at := greatest(clock_timestamp(),
      coalesce((select max(m.created_at) from public.messages m where m.match_id = conv), '-infinity'::timestamptz)
      + interval '1 microsecond');
    select array_agg(y.body order by y.created_at), array_agg(y.created_at order by y.created_at)
      into bodies, ats
      from (select m.body, m.created_at from public.messages m
            where m.match_id = conv and m.sender_id = me
              and m.created_at > new.created_at - interval '15 minutes'
            order by m.created_at desc limit 5) y;
  else
    return new;
  end if;
  n := coalesce(cardinality(bodies), 0);
  if n = 0 then return new; end if;
  -- chr(31) joins messages of one turn; chr(30) where someone else's text message came in between.
  seps := array_fill(''::text, array[n + 1]);
  for i in 1 .. n loop
    if tg_table_name = 'booking_messages' then
      seps[i + 1] := case when exists (select 1 from public.booking_messages r
                                        where r.booking_id = conv and r.kind = 'text' and r.sender_id is distinct from me
                                          and r.created_at > ats[i]
                                          and r.created_at <= case when i = n then new.created_at else ats[i + 1] end)
                          then chr(30) else chr(31) end;
    else
      seps[i + 1] := case when exists (select 1 from public.messages r
                                        where r.match_id = conv and r.sender_id <> me
                                          and r.created_at > ats[i]
                                          and r.created_at <= case when i = n then new.created_at else ats[i + 1] end)
                          then chr(30) else chr(31) end;
    end if;
    -- v11: only the end of each earlier message is read (SPLIT_LOOKBACK), so the work per message is bounded.
    bodies[i] := private.contact_split_tail(translate(bodies[i], chr(30) || chr(31), '  '));
  end loop;
  nxt := translate(coalesce(new.body, ''), chr(30) || chr(31), '  ');
  sep := seps[n + 1];
  -- Every run of recent messages ending with the new one, longest first: refuse when the new message completes a
  -- contact detail that the same run without it did not already contain.
  for i in 1 .. n loop
    prior := bodies[i];
    for j in i + 1 .. n loop
      prior := prior || seps[j] || bodies[j];
    end loop;
    k := private.contact_info_joined(prior || sep || nxt);
    if k is not null and private.contact_info_joined(prior) is null then
      raise exception '%', private.contact_message(k) using errcode = '23514', detail = 'contact:' || k,
        hint = 'Contact details split across messages are not allowed either.';
    end if;
  end loop;
  return new;
end;
$$;
revoke execute on function private.reject_split_contact() from public, anon, authenticated;
