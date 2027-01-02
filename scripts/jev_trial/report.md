# Trial of Jev on Swedish food names

## In short

- 60 foods, 240 requests to Jev.
- Every request got an answer.

| Question | Language | Right | Right if always guessing your commonest mark | At least 80% certain | Right among those |
|---|---|---|---|---|---|
| Spice | English | 60 of 60 (100%) | 51 of 60 (85%) | 56 of 60 (93%) | 56 of 56 (100%) |
| Spice | Swedish | 60 of 60 (100%) | 51 of 60 (85%) | 56 of 60 (93%) | 56 of 56 (100%) |
| Kind | English | 47 of 60 (78%) | 24 of 60 (40%) | 39 of 60 (65%) | 32 of 39 (82%) |
| Kind | Swedish | 45 of 60 (75%) | 24 of 60 (40%) | 37 of 60 (62%) | 33 of 37 (89%) |

- Spice, English: found 9 of 9 marked spices and called 0 of 51 other foods a spice.
- Spice, Swedish: found 9 of 9 marked spices and called 0 of 51 other foods a spice.
- Time per request: 0.11 s alone, 0.11 s when 8 are asked at a time.
- No request had to be asked twice.
- Cost of one label on all 2606 foods: about $0.0404 (369 tokens per food, at $0.042 per million input tokens, an assumed price, listed by third parties; change it with --price).
- Model that answered: jev-1.14.0.

Certainty is how likely Jev itself says its answer is. The certainty can be trusted as a filter if, among the answers Jev calls at least 80% certain, at least about 8 in 10 are right. With 60 foods this is only a rough indication.

## Right answers by how certain Jev was

| Certainty | Spice, English | Spice, Swedish | Kind, English | Kind, Swedish |
|---|---|---|---|---|
| under 50% | 0 of 0 | 0 of 0 | 1 of 2 | 3 of 4 |
| 50–59% | 2 of 2 | 2 of 2 | 6 of 7 | 0 of 2 |
| 60–69% | 1 of 1 | 0 of 0 | 3 of 6 | 4 of 8 |
| 70–79% | 1 of 1 | 2 of 2 | 5 of 6 | 5 of 9 |
| 80–89% | 0 of 0 | 0 of 0 | 8 of 12 | 6 of 8 |
| 90–100% | 56 of 56 | 56 of 56 | 24 of 27 | 27 of 29 |

## Which kinds get mixed up

Each row is your mark, each column the kind Jev found likeliest. Foods without an answer are not counted.

### Kind, English

| Your mark | base | component | dish | neither |
|---|---|---|---|---|
| base | 17 | 0 | 0 | 0 |
| component | 1 | 14 | 9 | 0 |
| dish | 0 | 0 | 12 | 0 |
| neither | 2 | 1 | 0 | 4 |

### Kind, Swedish

| Your mark | base | component | dish | neither |
|---|---|---|---|---|
| base | 17 | 0 | 0 | 0 |
| component | 1 | 13 | 10 | 0 |
| dish | 0 | 0 | 12 | 0 |
| neither | 2 | 2 | 0 | 3 |

## Wrong answers

### Spice, English

None.

### Spice, Swedish

None.

### Kind, English

| Food | Your mark | Jev's answer | base | component | dish | neither |
|---|---|---|---|---|---|---|
| Köttfärslimpa gris ugnsstekt hemlagad | component | dish | 0% | 2% | 98% | 0% |
| Potatissallad u. ägg kylvara | component | dish | 0% | 19% | 81% | 0% |
| Potatisgratäng m. mjölk kaffegrädde ost hemlagad | component | dish | 0% | 37% | 63% | 0% |
| Blomkål gratinerad | component | dish | 0% | 35% | 65% | 0% |
| Grönsaksbiff rotfruktsbiff stekt veg. | component | dish | 0% | 11% | 89% | 0% |
| Grönsaksbiff ärt- och kålrotsbiff stekt veg. kylvara | component | dish | 0% | 17% | 83% | 0% |
| Fisk m. apelsin chili ugnsstekt | component | dish | 0% | 2% | 98% | 0% |
| Hälleflundra panerad stekt | component | dish | 0% | 4% | 96% | 0% |
| Sojaprotein bitar frysvara typ Oumph® | component | base | 62% | 23% | 11% | 4% |
| Filmjölk långfil fett 3% berikad | neither | base | 52% | 15% | 6% | 27% |
| Våffelmix glutenfri | neither | base | 88% | 10% | 0% | 2% |
| Ripa stekt | component | dish | 12% | 15% | 71% | 2% |
| Saftsås | neither | component | 0% | 49% | 10% | 41% |

### Kind, Swedish

| Food | Your mark | Jev's answer | base | component | dish | neither |
|---|---|---|---|---|---|---|
| Köttfärslimpa gris ugnsstekt hemlagad | component | dish | 0% | 9% | 91% | 0% |
| Klyftpotatis u. skal ugnsstekt m. rapsolja | component | dish | 2% | 47% | 51% | 0% |
| Potatissallad u. ägg kylvara | component | dish | 0% | 38% | 62% | 0% |
| Potatiskrokett värmd frysvara | component | dish | 0% | 44% | 55% | 1% |
| Potatisgratäng m. mjölk kaffegrädde ost hemlagad | component | dish | 0% | 23% | 77% | 0% |
| Blomkål gratinerad | component | dish | 0% | 29% | 71% | 0% |
| Grönsaksbiff rotfruktsbiff stekt veg. | component | dish | 1% | 33% | 66% | 0% |
| Grönsaksbiff ärt- och kålrotsbiff stekt veg. kylvara | component | dish | 1% | 34% | 65% | 0% |
| Fisk m. apelsin chili ugnsstekt | component | dish | 0% | 15% | 85% | 0% |
| Hälleflundra panerad stekt | component | dish | 1% | 38% | 61% | 0% |
| Sojaprotein bitar frysvara typ Oumph® | component | base | 74% | 8% | 17% | 1% |
| Glassås choklad | neither | component | 4% | 49% | 15% | 32% |
| Filmjölk långfil fett 3% berikad | neither | base | 74% | 3% | 4% | 19% |
| Våffelmix glutenfri | neither | base | 90% | 7% | 0% | 3% |
| Saftsås | neither | component | 1% | 82% | 13% | 4% |

## Tokens and cost by question

| Question | Tokens per food | Cost for 2606 foods |
|---|---|---|
| Spice, English | 315 | $0.0345 |
| Spice, Swedish | 320 | $0.0351 |
| Kind, English | 404 | $0.0443 |
| Kind, Swedish | 437 | $0.0479 |
