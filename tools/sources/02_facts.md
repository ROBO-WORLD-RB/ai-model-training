# 02 — Verified fact sheet

Stages 2 and 3 of 5. Every real-world claim on the site is written from an entry here. The planner opened or searched all sources on **26 December 2026**. The reviewer re-opened 31 entries the same day; those carry **R3** after the grade, and every change is logged in `03_review.md`. "Read" is 26 December 2026 unless stated. Re-reads used the fetch tool's stored copies, captured between 26 October and 26 December 2026; where a living page's copy is older than two weeks the entry says so. Each claim is in our own words and worded the way the site can safely say it.

**Format.** `F-<stage>-<n>` · claim · *Source* · *Where* · *Durability* (durable / dated: show "as of …" / contested) · *Caution*.

**Verification grade.** **[P]** = primary source opened and read by a fetch tool. **[p]** = primary source, seen only in search-result excerpts. **[S]** = secondary source only. **R3** = re-opened by the stage 3 reviewer. The checker should re-open every **[p]** and **[S]** entry it traces. Entries marked **[S]** must be attributed in the prose ("according to …"). After the review: 45 of the 70 entries are [P] or partly [P], and the builder should prefer them when a stage has more facts than words.

Short source keys used below:

| Key | Source | URL |
|---|---|---|
| VASWANI | Vaswani et al., "Attention Is All You Need" (2017) | https://arxiv.org/abs/1706.03762v3 |
| GPT2 | Radford et al., "Language Models are Unsupervised Multitask Learners" (2019), copy of the paper | https://www.gwern.net/docs/ai/gpt/2019-radford.pdf |
| GPT2CARD | Model card for GPT-2 XL on Hugging Face | https://huggingface.co/openai-community/gpt2-xl |
| GPT3 | Brown et al., "Language Models are Few-Shot Learners" (2020) | https://arxiv.org/abs/2005.14165 |
| GPT4 | OpenAI, "GPT-4 Technical Report" (2023) | https://arxiv.org/html/2303.08774v6 |
| LLAMA3 | Meta, "The Llama 3 Herd of Models" (2024) | https://arxiv.org/abs/2407.21783v3 |
| LLAMACARD | Meta's Llama 3.1 model card, in Meta's own repository (the NVIDIA-hosted copy failed to load on 26 December 2026) | https://github.com/meta-llama/llama-models/blob/main/models/llama3_1/MODEL_CARD.md |
| LLAMABLOG | Meta, "Introducing Llama 3.1" (23 July 2024) | https://ai.meta.com/blog/meta-llama-3-1/ |
| HFLLAMA | Hugging Face blog, "Llama 3.1 – 405B, 70B & 8B" | https://huggingface.co/blog/llama31 |
| DEEPSEEK | DeepSeek-AI, "DeepSeek-V3 Technical Report" (Dec 2024) | https://arxiv.org/html/2412.19437v1 |
| AIINDEX1 | Stanford HAI, AI Index Report 2026, chapter 1 (R&D) | https://hai.stanford.edu/assets/files/ai_index_report_2026_chapter_1_research_development.pdf |
| AIINDEX | Stanford HAI, AI Index Report 2026, overview page | https://hai.stanford.edu/ai-index/2026-ai-index-report |
| IEA26 | IEA, "Key Questions on Energy and AI" (2026), executive summary | https://www.iea.org/reports/key-questions-on-energy-and-ai/executive-summary |
| INSTRUCT | Ouyang et al., "Training language models to follow instructions with human feedback" (2022) | https://arxiv.org/abs/2203.02155v1 |
| CARLINI | Carlini et al., "Extracting Training Data from Large Language Models" (2021) | https://arxiv.org/abs/2012.07805 |
| GOOGLEENV | Elsworth et al. (Google), "Measuring the environmental impact of delivering AI at Google Scale" (Aug 2025) | https://arxiv.org/abs/2508.15734v1 |
| NANOGPT | nanoGPT README (A. Karpathy) | https://github.com/karpathy/nanoGPT |
| IASR26 | International AI Safety Report 2026 (published 3 February 2026) | https://internationalaisafetyreport.org/publication/international-ai-safety-report-2026 |
| AIACT | EU AI Act, consolidated text as at 27 July 2026, on the European Commission's AI Act Service Desk | https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-53 and …/article-55 |

---

## Stage 1 — Who makes a model

**F-1-1** [P] · The transformer, the design behind today's language models, was published in 2017 by eight researchers at Google Brain, Google Research and the University of Toronto. It was built for translation. Its base version had about 65 million parameters, and the larger version trained for 3.5 days on eight graphics processors. · *Source* VASWANI · *Where* author list; §5.2 (hardware, schedule); Table 3 (base row ends in 65 ×10⁶) · *Durable* · *Caution* do not give the larger model's parameter count; the fetched text was cut off before that row.

**F-1-2** [P] R3 · OpenAI's GPT-2 (2019) had 1.5 billion parameters in its largest version and learned from about 40 GB of web text that OpenAI has not released. · *Source* GPT2CARD; GPT2 · *Where* model card "Model Details" and "Training Data" · *Durable* · *Caution* "40 GB" is text size, not tokens. The card's side panel rounds the file to "2B params"; use the card's own text, 1.5 billion.

**F-1-3** [P] · GPT-3 (2020) had 175 billion parameters in 96 layers and read 2,048 tokens at a time. It was trained on 300 billion tokens, on V100 graphics processors in a cluster provided by Microsoft. · *Source* GPT3 · *Where* Table 2.1 and its caption; §2.1; training-details passage reported by the fetch · *Durable*.

**F-1-4** [P] · Meta's Llama 3.1 405B (July 2024) has 405 billion parameters in 126 layers, each 16,384 numbers wide. It was trained on about 15.6 trillion tokens, on up to 16,000 H100 graphics processors. · *Source* LLAMA3 · *Where* §1–2 (tokens); Table 3 (layers, width, 128 heads); §3.3.1 (hardware) · *Durable* · *Caution* say "up to 16,000".

**F-1-5** [P] · DeepSeek-V3 (December 2024) has 671 billion parameters, of which 37 billion are active for any one token. Its makers report training on 14.8 trillion tokens with 2,048 H800 graphics processors in under two months: 2.788 million processor-hours, which they price at $5.576 million assuming $2 per processor-hour. They say this excludes earlier research and experiments. · *Source* DEEPSEEK · *Where* abstract; §1 and Table 1; §3.1 · *Durable* (a dated report) · *Caution* always pair the dollar figure with "by their own estimate, final run only". Not the cost of building the model.

**F-1-6** [P] R3 · In 2025, companies produced more than 90% of the AI models that researchers count as notable (93 of 102). By country, the United States produced the most (59), then China (35), then South Korea (8). OpenAI (20), Google (14) and Alibaba (11) released the most. · *Source* AIINDEX1 · *Where* p. 16 and figure 1.1.1 (countries); p. 18 and figures 1.1.4, 1.1.6 (sectors, organisations); footnote 1 (data snapshot 22 April 2026) · *Dated: "in 2025, according to Stanford's AI Index 2026"* · *Caution* "notable" is a hand-curated list from Epoch AI, not a census. The reviewer re-read the chapter and confirmed 59, 35 and 8; the 50 and 30 seen in search excerpts belong to an earlier release and must not be used. The text gives the industry share as 91.2%.

**F-1-7** [P] R3 · The most expensive models are now the least documented. The AI Index reports that OpenAI, Anthropic and Google have not disclosed parameter counts, training-data sizes or training time for several of their most resource-hungry models, and that 81 of the 102 notable models of 2025 were released without their training code. · *Source* AIINDEX1 · *Where* pp. 14 and 22 (undisclosed figures); p. 21 and figure 1.1.9 (training code) · *Dated (2025 data)*.

**F-1-8** [p] · OpenAI's own report on GPT-4 says it gives no detail about the model's architecture or size, the hardware, the training compute or how the dataset was built, citing competition and safety. · *Source* GPT4 · *Where* §2 "Scope and Limitations" · *Durable*.

**F-1-9** [p] · Building a large model takes hundreds of people. The Llama 3 paper lists more than 500 authors and the DeepSeek-V3 report about 200. · *Source* arXiv listing pages for LLAMA3 (when the stage 5 checker opened it on 26 December 2026 the page listed several hundred names and "460 additional authors not shown"; an earlier excerpt read "and 532 other authors") and DEEPSEEK ("and 199 other authors") · *Durable* · *Caution* author counts, not staff counts.

**F-1-10** [P] R3 · Private investment in AI in the United States reached about $286 billion in 2025, against about $12 billion in China: roughly 23 times as much. · *Source* AIINDEX (overview page, investment chart: $285.88 billion, $12.41 billion; Europe $20.92 billion) · *Dated (2025)* · *Caution* "23 times" is our arithmetic. The takeaways article first cited would not load its text for the reviewer; the chart text read by the fetch gives the figures without the word "private", which comes from the report's standard measure. The checker should confirm that word.

## Stage 2 — Data

**F-2-1** [P] · GPT-3's makers published its reading list: filtered web pages from Common Crawl (410 billion tokens, 60% of what the model saw), a second web collection (22%), two book collections (8% each) and English Wikipedia (3%). · *Source* GPT3 · *Where* Table 2.2; §2.2 · *Durable* · *Caution* percentages are sampling weights during training, not shares of the raw data.

**F-2-2** [p] · Common Crawl is a non-profit founded in 2007 that has collected web pages since 2008 and gives the archive away. It publishes a new crawl of billions of pages about once a month. · *Source* Common Crawl — https://commoncrawl.org/ and https://commoncrawl.org/overview · *Where* home page statements · *Dated for sizes; durable for the description*.

**F-2-3** [P] R3 · Meta describes Llama 3's training text as roughly half general knowledge, a quarter mathematics and reasoning, 17% code and 8% text in many languages, with knowledge up to the end of 2023. Its model card calls the source a mix of "publicly available online data" (four words quoted) and does not itemise it. · *Source* LLAMA3 §3.1, §3.1.2; LLAMACARD training-data row and "Data Freshness" (cutoff December 2023) · *Durable*.

**F-2-4** [p] · Some text is licensed. Reddit told investors in 2024 that it had signed data-licensing deals worth $203 million in total over two to three years. · *Source* Reddit, Inc., Form S-1 (SEC) — https://www.sec.gov/Archives/edgar/data/1713445/000162828024006294/reddits-1q423.htm · *Where* "Data Licensing" and the January 2024 arrangements passage · *Durable (a dated filing)* · *Caution* the filing does not name the buyers.

**F-2-5** [P] R3 · Apple says its 2025 models were trained on a mix of web pages it crawled, licensed collections and synthetic text. · *Source* Apple, "Apple Intelligence Foundation Language Models: Tech Report 2025" — https://arxiv.org/abs/2507.13575 · *Where* abstract · *Durable*.

**F-2-6** [p] · Text written by other models is used too. TinyStories (2023) is a set of very simple short stories written by GPT-3.5 and GPT-4. Models with under 10 million parameters trained on it can write coherent English. · *Source* Eldan & Li — https://arxiv.org/abs/2305.07759 · *Where* abstract · *Durable*.

**F-2-7** [p] · People write and grade examples. For InstructGPT, OpenAI hired about 40 contractors to write model answers and to rank the model's outputs. Llama 3's makers describe annotators ranking pairs of answers and editing the better one. · *Source* INSTRUCT §1, §5.3; LLAMA3 §4.2.1 [P] · *Durable*.

**F-2-8** [S] R3 · **Contested: the labour behind labelling.** (a) A TIME investigation published on 18 January 2023 reported that workers in Kenya, employed by the outsourcing firm Sama, labelled text describing violence and abuse for OpenAI for take-home pay of about $1.32 to $2 an hour, while contracts set OpenAI's payment to Sama at $12.50 an hour. (b) In the same article Sama replied that workers could earn $1.46 to $3.74 an hour after tax and that the $12.50 covered all of its costs, and OpenAI said that Sama managed pay and wellbeing. — https://time.com/6247678/openai-chatgpt-kenya-workers/ · *Contested; attribute each statement to TIME, Sama or OpenAI* · *Caution* no verdict. The planner's two further points (a Fairwork score for Sama, and a report that this work is the only job available to many workers) were not re-opened: do not use them unless the checker opens https://fairwork.oii.ox.ac.uk/wp-content/uploads/sites/17/2025/12/Fairwork-Report-Sama_2025.pdf and https://www.context.news/?p=92267. Do not cite CBS for the $12.50 figure; TIME is the source we read.

**F-2-9** [S] R3 · **Contested: copyright.** Writers and publishers say training on their work without permission breaks copyright law. Developers say it is fair use. As of December 2026 United States courts have ruled both ways on different facts. (a) 23 June 2025, *Bartz v. Anthropic*: a judge held that training on books was fair use, and so was scanning books the company had bought, but keeping a library of pirated copies was not; the case settled for $1.5 billion, and the court gave final approval on 20 July 2026. — https://ailawsuittracker.com/rulings/ (b) 29 September 2026, *Thomson Reuters v. Ross*: an appeals court upheld a ruling that copying a competitor's legal summaries to train a legal search tool was not fair use. It was the first US appeals ruling on AI training, and it did not concern a text-generating model. The court refused to rehear the case on 2 December 2026, and Ross has said it will ask the Supreme Court to review it. — https://www.ballardspahr.com/insights/alerts-and-articles/2026/10/third-circuit-addresses-fair-use-in-ai-training-but-leaves-generative-ai-questions-unresolved ; https://ailawsuittracker.com/rulings/ ; https://www.niemanlab.org/2026/09/federal-appeals-court-upholds-thomson-reuters-landmark-ai-copyright-win/ (c) *The New York Times v. OpenAI and Microsoft*, filed 27 December 2023, had no ruling on fair use by December 2026; both sides asked the court for judgment in September 2026. — https://ailawsuittracker.com/cases/new-york-times-v-openai/ · *Dated: "as of December 2026"; contested* · *Caution* these come from a legal tracker (page updated 25 December 2026) and a law firm's note, not court documents; the two agree on (b). State outcomes only, give no view, and list this entry first in the README's refresh list.

**F-2-10** [P] R3 for the status, [p] for the conclusion · The US Copyright Office's report on AI training was released in a pre-publication version on 9 May 2025, and the final version had still not been published in December 2026. It does not settle the question either way: it says the answer depends on the facts of each use. · *Source* US Copyright Office, "Copyright and Artificial Intelligence, Part 3: Generative AI Training" — https://www.copyright.gov/ai/ · *Where* the Office's AI page (status); Part 3 fair-use chapter (conclusion, not re-opened) · *Dated (May 2025; status checked December 2026)*.

**F-2-11** [P] R3 for the two documents, [S] for the date · Consent tools exist but are voluntary signals. OpenAI documents a crawler called GPTBot and says that a website which disallows it in its robots.txt file is signalling that its pages should not be used for training. In the European Union, makers of general-purpose models have since 2 August 2025 had to keep a policy for respecting such opt-outs and to publish a summary of what they trained on. · *Source* OpenAI, "Overview of OpenAI Crawlers" — https://developers.openai.com/api/docs/bots (copy of 25 December 2026); AIACT Article 53(1)(c)–(d) (copy of 29 November 2026; official text: https://eur-lex.europa.eu/eli/reg/2024/1689/en) · *Dated* · *Caution* the Act was amended in July 2026 (the "Digital Omnibus on AI"). The consolidated Article 53 shows no change, and several law-firm summaries (for example https://cms.law/en/gbr/publication/the-eu-s-digital-omnibus-streamlined-ai-act-compliance-rules-are-now-in-force) say the general-purpose-model duties have applied since 2 August 2025 and were not postponed; what moved was the high-risk rules. Do not describe the amendment on the site.

**F-2-12** [p] · Models can memorise. Researchers got GPT-2 to output hundreds of passages copied from its training data word for word, including names, phone numbers and email addresses. · *Source* CARLINI · *Where* abstract · *Durable* · *Caution* an attack on GPT-2; do not generalise to "all models leak".

## Stage 3 — Cleaning

**F-3-1** [P] · Meta lists what it removed before training Llama 3: websites likely to hold personal data or unsafe content; page markup; copies (the same address, near-identical documents, and lines repeated many times); repetitive or low-quality text found by rules; and text that a small scoring model judged poor. · *Source* LLAMA3 · *Where* §3.1.1 · *Durable*.

**F-3-2** [P] · Cleaning discards most of the raw material. For GPT-3, 45 terabytes of compressed Common Crawl text became 570 gigabytes after filtering and removing duplicates. · *Source* GPT3 · *Where* §2.2 · *Durable* · *Caution* our arithmetic: about 1.3% kept by size; say "about one part in eighty".

**F-3-3** [P] · Held-back text matters at any scale. GPT-3's makers tried to remove benchmark questions from the training data, found a bug had let some through, and could not afford to train again. · *Source* GPT3 · *Where* §2.2 (and §4) · *Durable*.

## Stage 4 — Tokens

**F-4-1** [p] · Most language models split text into sub-word pieces with byte-pair encoding: start from single characters and repeatedly merge the most frequent neighbouring pair. Sennrich, Haddow and Birch brought the method to language processing in 2015. · *Source* https://arxiv.org/abs/1508.07909v2 · *Where* abstract; §3.2 · *Durable*.

**F-4-2** [p] · GPT-2's vocabulary has 50,257 tokens; GPT-3 reused it. Llama 3 and DeepSeek-V3 use about 128,000. · *Source* GPT2 §2.2–2.3; GPT3 §3.3 [P]; LLAMA3 §3.2 [P]; DEEPSEEK §4.1 [P] · *Durable* · *Caution* the 50,257 figure was seen in summaries of the paper, not in the PDF itself.

**F-4-3** [P] R3 · OpenAI's rule of thumb for English: one token is about four characters, or three quarters of a word. · *Source* OpenAI Help Center, "What are tokens and how to count them?" — https://help.openai.com/en/articles/4936856-what-are-tokens-and-how-to-count-them · *Where* "rules of thumb" list · *Durable (a living help page)*.

## Stage 5 — The untrained model

**F-5-1** [P] · A model's size is set before training. GPT-3 stacks 96 layers of width 12,288 with 96 attention heads; Llama 3.1 405B stacks 126 layers of width 16,384 with 128 heads. · *Source* GPT3 Table 2.1; LLAMA3 Table 3 · *Durable* · *Use* beside the lab's 2 layers, width 32, 4 heads.

**F-5-2** [P] · In attention, each position scores every earlier position by a dot product, the scores are divided by the square root of the vector size, and a softmax turns them into weights. · *Source* VASWANI · *Where* §3.2.1 · *Durable*.

## Stage 6 — Where training runs

**F-6-1** [P] · Llama 3.1 405B was trained in Meta's own data centres on up to 16,000 H100 processors, each rated at 700 watts. · *Source* LLAMA3 · *Where* §3.3.1 · *Durable*.

**F-6-2** [P] R3 · Meta's model card gives the bill in processor time: 30.84 million processor-hours for the 405B model and 39.3 million for the family, on processors rated at 700 watts, with estimated emissions of 11,390 tons of CO₂-equivalent before counting Meta's clean-energy purchases, and zero after. · *Source* LLAMACARD · *Where* "Training Energy Use" and "Training Greenhouse Gas Emissions" paragraphs and table · *Durable* · *Caution* the card writes "tons" and does not say metric; keep its word. Its two columns are headed location-based and market-based; "before and after clean-energy purchases" is our gloss, so keep the card's terms in the deeper layer. Our arithmetic: 30.84 million hours × 0.7 kW ≈ 21.6 GWh for the processors alone, at rated power. Label it "our arithmetic".

**F-6-3** [P] R3 · Data centres used about 485 terawatt-hours of electricity in 2025, 17% more than the year before. The International Energy Agency expects about 950 by 2030, around 3% of world demand. Use by AI-focused data centres grew 50% in 2025. · *Source* IEA26 · *Where* executive summary · *Dated: "2025, IEA"* · *Caution* the page gives the report's year (2026) but no month; do not print a month.

**F-6-4** [P] R3 · Data centres accounted for about 1.5% of the world's electricity demand in 2025. · *Source* IEA topic page — https://iea.org/topics/artificial-intelligence · *Dated*.

**F-6-5** [P] R3 · In the United States, data centres used about 176 terawatt-hours in 2023, about 4.4% of the country's electricity; a government laboratory projects 325 to 580 by 2028 (6.7% to 12%). · *Source* Lawrence Berkeley National Laboratory news release of 15 January 2025 on its 2024 report — https://newscenter.lbl.gov/2025/01/15/berkeley-lab-report-evaluates-increase-in-electricity-demand-from-data-centers/ · *Dated (2023 data)*.

**F-6-6** [P] R3 · The United States hosts about 5,400 data centres (5,427), more than ten times any other country (Germany 529, United Kingdom 523, China 449). · *Source* AIINDEX1 p. 32, figure 1.3.2 (2025 counts from Cloudscene) · *Dated (2025)* · *Caution* all data centres, not only AI ones.

**F-6-7** [P] R3 · The biggest recent training runs are estimated to have drawn more than 100 megawatts while running. · *Source* AIINDEX1 p. 34, figure 1.4.2 (Grok 3, Llama 4 Behemoth) · *Dated; an estimate* · *Caution* say "estimated".

**F-6-8** [P] R3 for (a) and the AI Index figure, [p] for the Google blog · **Contested: energy and water.** (a) Per question, use is small and falling: Google measured its median text prompt at 0.24 watt-hours and 0.26 millilitres of water, and the IEA says energy per task has fallen at least tenfold a year in recent years. — GOOGLEENV abstract; IEA26. (b) In total, use is rising fast (F-6-3) and concentrates in a few places. (c) Per-question figures leave out training and depend on method: Google's own write-up shows a narrower method would give 0.10 watt-hours for the same prompt, and the AI Index estimates that training one 2025 model (Grok 4) emitted about 72,800 tons of CO₂-equivalent. — Google Cloud blog https://cloud.google.com/blog/products/infrastructure/measuring-the-environmental-impact-of-ai-inference ; AIINDEX1 pp. 33–35, figure 1.4.3. · *Contested; dated* · *Caution* give all three; no verdict. Google's figures are a company measuring itself. The AI Index writes "tons"; keep its word. The 0.10 figure was not re-opened: leave it out unless the checker opens the blog.

**F-6-9** [P] · Cooling often uses water. A Congressional Research Service report, citing an International Energy Agency study, puts a 100-megawatt US data centre at about 2 million litres of water a day, of which about 725,000 litres are consumed on site. · *Source* Congressional Research Service R48646, citing the IEA — https://www.everycrsreport.com/reports/R48646.html · *Dated* · *Caution* an illustrative average. Corrected in the fix round of 26 December 2026: the stage 5 checker read the report and found no "2,600 households" figure in it (its only households sentence is about electricity); the litres figures are as the checker read them.

**F-6-10** [P] R3 · A small model needs far less. One graphics processor trains a 6-layer character-level model on Shakespeare in about 3 minutes; repeating the smallest GPT-2 (124 million parameters) takes about 4 days on eight. · *Source* NANOGPT · *Where* README, quick start and "reproducing GPT-2" · *Durable (documented; hardware named: A100)*.

## Stage 7 — How training works

**F-7-1** [p] · The training task is to predict the next token. OpenAI's researchers put the objective as predicting the next token on a web page. · *Source* INSTRUCT · *Where* §1 · *Durable*.

**F-7-2** [P] · Llama 3.1 405B's published recipe uses the same ingredients as the lab: the AdamW optimiser, a learning rate that climbs for 8,000 steps to a peak of 0.00008 and then falls along a cosine curve over 1.2 million steps, with 4 to 16 million tokens per step. · *Source* LLAMA3 · *Where* §3.4.1 · *Durable* · *Use* beside the lab's 1,200 steps of 256 tokens and peak 0.006.

**F-7-3** [P] · DeepSeek-V3 also reports AdamW, a warm-up, a cosine decay and clipping of the gradient at 1.0. · *Source* DEEPSEEK · *Where* §4.2 · *Durable*.

**F-7-4** [p] · AdamW is the Adam optimiser with weight decay applied separately from the gradient step (Loshchilov and Hutter, 2017). · *Source* https://arxiv.org/abs/1711.05101 · *Where* abstract · *Durable*.

## Stage 8 — Evaluation

**F-8-1** [p] · Public benchmarks are fixed sets of questions. One well-known example, MMLU, has multiple-choice questions in 57 subjects. · *Source* Hendrycks et al. — https://arxiv.org/abs/2009.03300 · *Where* abstract · *Durable*.

**F-8-2** [P] R3 · Scores can mislead. Test questions leak into training data (F-3-3), and tests wear out: the AI Index reports that evaluations meant to stay hard for years are now saturated within months. · *Source* AI Index 2026, chapter 2 — https://hai.stanford.edu/assets/files/ai_index_report_2026_chapter_2_technical.pdf · *Where* chapter highlights p. 71; p. 79 (contamination, saturation) · *Dated (2025–26)*.

**F-8-3** [p] · People judge too. InstructGPT was assessed by asking labellers which of two answers they preferred. · *Source* INSTRUCT abstract, §4 · *Durable*.

**F-8-4** [P] R3 · Safety testing is partly a legal duty. Under the EU AI Act, makers of the most capable general-purpose models (the Act calls them models with systemic risk) must evaluate them, including with adversarial testing, assess and reduce those risks, report serious incidents and protect the model against attack. · *Source* AIACT Article 55(1)(a)–(d) (copy of 28 November 2026; official text: https://eur-lex.europa.eu/eli/reg/2024/1689/en) · *Dated* · *Caution* the reviewer read the article itself in the Commission's consolidated text as at 27 July 2026; it carries no change from the 2026 amendment.

**F-8-5** [P] R3 · An international report by more than 100 experts (February 2026) sorts the risks of general-purpose AI into malicious use, malfunctions and systemic risks. It says the evidence is uneven and makes no specific policy recommendations. · *Source* IASR26; abstract at https://arxiv.org/abs/2602.21012 · *Where* summary pages; abstract (number of experts) · *Dated (2026)*.

## Stage 9 — Fine-tuning and alignment

**F-9-1** [p] · A text predictor becomes an assistant through more training. For InstructGPT, people wrote example answers and the model was trained on them; then people ranked the model's answers, and those rankings were used as a reward. Labellers preferred answers from the tuned 1.3-billion-parameter model to those from the untuned 175-billion one. · *Source* INSTRUCT · *Where* abstract; §3 · *Durable*.

**F-9-2** [P] · Llama 3's assistant version went through six rounds of this: training on chosen examples, picking the best of 10 to 30 sampled answers with a scoring model, and training on human preferences between pairs of answers. · *Source* LLAMA3 · *Where* §4.1–4.2 · *Durable*.

**F-9-3** [P] R3 · Finished chat products also give the model written instructions before each conversation, called a system prompt. Anthropic publishes one version of the core system prompt used in its Claude apps, and says that other versions are in use which it does not publish. · *Source* Anthropic, "System prompts" — https://platform.claude.com/docs/en/release-notes/system-prompts · *Where* opening paragraphs · *Dated (a living page)* · *Caution* corrected at stage 3: the page no longer supports "publishes the ones its apps use". One company's practice. Do not say all companies publish theirs.

**F-9-4** [p], (c) [P] R3 · **Contested: does this make models safe?** (a) Its developers report gains: InstructGPT made up facts less often and produced less toxic text than the untuned model. — INSTRUCT abstract. (b) The same paper states limits: the model's behaviour reflects the judgement of about 40 mostly English-speaking contractors, and it still makes simple mistakes. — INSTRUCT §5.3. (c) The AI Index counted a record 362 reported AI incidents in 2025. — AIINDEX overview page. (d) The International AI Safety Report says the evidence on these risks is uneven and that experts disagree about what comes next; it makes no specific policy recommendation. — F-8-5. · *Contested* · *Caution* no verdict; the lab's stage 9 must not be presented as alignment.

**F-9-5** [p] · Fine-tuning can be cheap. LoRA trains a few small added matrices and leaves the original weights alone; its authors report up to 10,000 times fewer trainable parameters than fully retraining GPT-3. · *Source* Hu et al. — https://arxiv.org/abs/2106.09685 · *Where* abstract · *Durable*.

## Stage 10 — Compression

**F-10-1** [P] R3 · Storing each weight in fewer bits shrinks a model. Llama 3.1 405B needs about 810 GB of memory at 16 bits per weight, 405 GB at 8 bits and 203 GB at 4 bits, and fewer bits can cost some accuracy. Meta says it cut its own copy from 16-bit to 8-bit numbers so that the model runs on a single server. · *Source* HFLLAMA; LLAMABLOG · *Where* "Inference memory requirements" table and the paragraph on precision; Meta's post, passage on 8-bit numerics · *Durable*.

**F-10-2** [p] · Distillation trains a small "student" model to copy a large "teacher". DistilBERT (2019) came out 40% smaller and 60% faster while keeping 97% of the teacher's score on language-understanding tests. · *Source* Sanh et al. — https://arxiv.org/abs/1910.01108v1 ; Hinton, Vinyals & Dean — https://arxiv.org/pdf/1503.02531 · *Where* abstracts · *Durable*.

**F-10-3** [P] R3 · Phones push this furthest. Apple's 2025 on-device model has about 3 billion parameters and was trained to work at 2 bits per weight. · *Source* Apple, "Apple Intelligence Foundation Language Models: Tech Report 2025" — https://arxiv.org/abs/2507.13575v2 · *Where* abstract · *Durable*.

## Stage 11 — Deployment

**F-11-1** [P] R3 · Some makers publish the weights file for anyone to download; Meta reported more than 300 million downloads of Llama models by July 2024. Others keep the weights and sell access. · *Source* LLAMABLOG (23 July 2024) · *Where* introduction · *Dated (July 2024)*.

**F-11-2** [P] R3 · Access is commonly sold by the token. · *Source* OpenAI Help Center (as F-4-3) · *Where* passage on token pricing · *Durable* · *Caution* no prices on the site. Corrected at stage 3: the page does not say that tokens sent in and tokens generated are priced separately, so do not say it.

**F-11-3** [P] R3 · A weights file should hold numbers only. PyTorch's documentation says its file loader is built on Python's pickle and must never be used on data from an untrusted source; the loader now reads weights only unless told otherwise. · *Source* PyTorch docs, `torch.load` — https://docs.pytorch.org/docs/main/generated/torch.load.html ; "Serialization semantics" — https://docs.pytorch.org/docs/main/notes/serialization.html · *Durable* · *Use* why the lab's model file is plain JSON, and for the kit. · *Caution* corrected at stage 3: the page read does not name the version in which the default changed, so do not print a version number.

**F-11-4** [P][p] · Training is paid for once; serving is paid for on every request. Google reports its median text prompt at 0.24 watt-hours, 33 times less than a year earlier. · *Source* GOOGLEENV abstract · *Dated (Aug 2025)* · *Caution* as F-6-8.

## Stage 12 — Inference

**F-12-1** [p] · A model writes one token at a time, each chosen using everything written so far. · *Source* GPT3 abstract ("autoregressive", one word); OpenAI Help Center (as F-4-3), "How token counts are calculated" · *Durable*.

**F-12-2** [p] · Always taking the most likely token gives dull, repetitive text. Samplers therefore draw at random from the likely candidates: temperature flattens or sharpens the odds, and top-k keeps only the k best. · *Source* Holtzman et al., "The Curious Case of Neural Text Degeneration" — https://arxiv.org/abs/1904.09751 · *Where* abstract; introduction · *Durable*.

**F-12-3** [P] R3 · The context window is how much text the model can consider at once: 1,024 tokens for GPT-2, 2,048 for GPT-3, 128,000 for Llama 3.1, and 1 million for some commercial models in 2026. · *Source* GPT2 §2.3 [p]; GPT3 §2.1; LLAMABLOG; Anthropic, "1M context is now generally available" (13 March 2026; Claude Opus 4.6 and Sonnet 4.6) — https://claude.com/blog/1m-context-ga · *Dated for the last figure: "in 2026"* · *Caution* the only primary source seen for 1 million is Anthropic's post about two of its models, so say "some", and name no ranking. 1 million tokens ≈ 750,000 English words by F-4-3 (our arithmetic).

**F-12-4** [P] R3 · The same question can get different answers because each token is drawn at random (F-12-2). Even a fixed random seed is no lasting promise: one provider's documentation says a seed repeats an answer in back-to-back requests but does not guarantee the same result in the long term, because the model behind the service can be updated. · *Source* Cohere docs, "Predictable outputs" — https://docs.cohere.com/docs/predictable-outputs (copy of 23 November 2026) · *Dated* · *Caution* rewritten at stage 3. The planner's wording (results not repeatable even with randomness at zero) is contradicted by this page, which says a temperature of zero always gives the same output. Say "one provider". The lab's own generator is exactly repeatable for a given seed; say so.

## What next

**F-N-1** [p] · Most custom models are adapted rather than trained from nothing. LoRA's authors describe pre-training once and then adapting as a central pattern of the field, and a 2025 study of 1.86 million models on Hugging Face maps large family trees of fine-tuned descendants. · *Source* Hu et al. (as F-9-5) abstract; Laufer, Oderinwale & Kleinberg, "Anatomy of a Machine Learning Ecosystem: 2 Million Models on Hugging Face" — https://arxiv.org/html/2508.06811v1 · *Durable* · *Caution* supports "usually" or "commonly", not a percentage.

**F-N-2** — The ladder uses F-6-10 (one processor, minutes to days), F-1-5 (2,048 processors, two months) and F-1-4 with F-6-2 (16,000 processors, 30.84 million processor-hours). No new claims.

## The site's own texts and fonts

**F-D-1** [p] · *Aesop's Fables*, translated by George Fyler Townsend (1814–1900), published by George Routledge and Sons, London, in 1867 as *Three Hundred Aesop's Fables*. Our copy is Project Gutenberg ebook 21, with its header, licence, preface, life of Aesop and footnotes removed. · *Source* https://en.wikisource.org/wiki/Three_Hundred_Aesop's_Fables ; https://www.gutenberg.org/ebooks/21 · *Durable* · *Caution* one library catalogue note mentions an earlier printing in 1865. Label it "1867 edition", not "first published 1867".

**F-D-2** [p] · *Romeo and Juliet* by William Shakespeare was first printed in 1597; the fuller text most editions follow was printed in 1599. Our copy is the Romeo and Juliet portion of the public-domain "Tiny Shakespeare" file. · *Source* Folger Shakespeare Library — https://www.folger.edu/explore/shakespeares-works/romeo-and-juliet/an-introduction-to-this-text/ · *Durable*.

**F-D-3** [own tooling] · The third text is synthetic: 120,048 characters of simple English sentences (239 different words) produced by our own seeded grammar script. · *Source* `spikes/scripts/make_synth.js` · *Durable*.

**F-D-4** [P] · Fonts: Martian Mono (copyright 2021 The Martian Mono Project Authors) and Atkinson Hyperlegible Next (copyright 2020–2024 The Atkinson Hyperlegible Next Project Authors), both under the SIL Open Font License 1.1. · *Source* LICENSE files in `@fontsource-variable/martian-mono@6.0.0` and `@fontsource-variable/atkinson-hyperlegible-next@6.0.0` · *Durable*.

## Measured by our own tooling (label "recorded" or "live", never "fact about the world")

Numbers the site may state about itself, with methods, are in `02_plan.md` §3: steps per second, the default run's losses and baselines, word share, the 8-bit comparison and the fine-tuning comparison. They must be re-measured by the builder's `tools/` scripts before they are printed.

## Looked for and not verified: do not use

1. The parameter count of the larger 2017 transformer (213 million from memory; the table row was not readable).
2. That backpropagation was introduced by Rumelhart, Hinton and Williams in *Nature* in 1986. True from memory, but no source was opened. Either leave the history out or add and check the link.
3. GPT-2's starting weights being drawn with standard deviation 0.02, and any claim about how production models are initialised.
4. Any training cost in dollars other than DeepSeek's own estimate (F-1-5). Third-party cost estimates for GPT-4 or Gemini were not checked.
5. The number of graphics processors, the power or the cost of any model from OpenAI, Anthropic, Google or xAI. Only the AI Index's estimates (F-6-7, F-6-8c) were seen.
6. The share of news sites that block AI crawlers, and any count of opt-outs.
7. Who bought Reddit's data (press reports name Google; the filing does not).
8. Water use by US data centres in gallons or litres as a national total. Only the single 100-megawatt illustration in F-6-9 was read.
9. Global counts of data-labelling workers (figures of 150 to 430 million attributed to the World Bank appeared in secondary reports only).
10. (Resolved at stage 3: Meta's post was re-opened and the point is now part of F-10-1.)
11. Any statement that current frontier models have about a trillion parameters. The AI Index says recent counts are mostly undisclosed.
12. The Kadrey v. Meta ruling's details, any United Kingdom or European Union court ruling on training data, and the wording of the Third Circuit's opinion beyond what F-2-9(b) says.
13. That answers differ even with the randomness set to zero. The provider page re-opened at stage 3 says the opposite (F-12-4).
14. The PyTorch version in which loading weights only became the default (F-11-3). Do not print a version number.
15. That tokens sent in and tokens generated are priced separately (F-11-2). True of several price lists, but no source was opened.
16. The Fairwork score for Sama and the claim that labelling is the only job available to many workers (F-2-8), unless the checker opens those two sources.
17. The month in which the IEA published its 2026 report (F-6-3), and Google's 0.10 watt-hour figure (F-6-8c), unless opened.
18. Any description of what the July 2026 amendment to the EU AI Act changed (F-2-11).
