//! The TinyASR model files at the pinned revision, with the languages of each
//! (the codes are the ones inside the file).

pub struct ModelFile {
    pub file: &'static str,
    /// Of the packed file.
    pub bytes: u64,
    pub sha256: &'static str,
    pub codes: &'static [&'static str],
}

impl ModelFile {
    pub fn local_name(&self) -> &'static str {
        self.file.trim_end_matches(".gz")
    }
}

/// What the user can pick: one language, or all languages of a pack at once.
pub struct Choice {
    pub codes: Vec<&'static str>,
    pub model: &'static ModelFile,
}

/// Every language once, from the first pack that has it, then the packs that
/// understand English mixed with other languages.
pub fn choices() -> Vec<Choice> {
    let mut choices: Vec<Choice> = Vec::new();
    for model in PACKS {
        for &code in model.codes {
            if !choices.iter().any(|choice| choice.codes == [code]) {
                choices.push(Choice {
                    codes: vec![code],
                    model,
                });
            }
        }
    }
    choices.extend(MIXED.iter().filter_map(|file| {
        let model = PACKS.iter().find(|model| model.file == *file)?;
        Some(Choice {
            codes: model.codes.to_vec(),
            model,
        })
    }));
    choices
}

const MIXED: &[&str] = &[
    "en-fa.tzf.gz",
    "en-ru-uk.tzf.gz",
    "en-es-it-pt.tzf.gz",
    "en-km.tzf.gz",
];

/// Silero VAD: tells speech from silence.
pub static VAD: ModelFile = ModelFile {
    file: "silero_vad.onnx.gz",
    bytes: 1_936_861,
    sha256: "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
    codes: &[],
};

/// A language in several packs comes from the first one: the dedicated pack, or
/// for English the one with the best published accuracy.
static PACKS: &[ModelFile] = &[
    ModelFile {
        file: "en-ru-uk.tzf.gz",
        bytes: 33_400_935,
        sha256: "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
        codes: &["en", "ru", "uk"],
    },
    ModelFile {
        file: "fa.tzf.gz",
        bytes: 35_815_690,
        sha256: "88dce8f9af55e337f325834222808017fe5764a35e5a8ac52375b4779808e71f",
        codes: &["fa"],
    },
    ModelFile {
        file: "en-fa.tzf.gz",
        bytes: 30_111_631,
        sha256: "026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411",
        codes: &["en", "fa"],
    },
    ModelFile {
        file: "en-es-it-pt.tzf.gz",
        bytes: 32_201_841,
        sha256: "7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20",
        codes: &["en", "es", "it", "pt"],
    },
    ModelFile {
        file: "en-km.tzf.gz",
        bytes: 30_127_841,
        sha256: "3c967ecf85208ef859f8610084df306b844f01a82f072aeda1413f960774d590",
        codes: &["en", "km"],
    },
    ModelFile {
        file: "bn.tzf.gz",
        bytes: 35_834_382,
        sha256: "acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791",
        codes: &["bn"],
    },
    ModelFile {
        file: "am.tzf.gz",
        bytes: 36_730_123,
        sha256: "51a75b6df8bdc1b1d220015c5a9849499dfe63b8e1c59b7e9d4fa5777f6bb827",
        codes: &["am"],
    },
    ModelFile {
        file: "ar.tzf.gz",
        bytes: 31_288_180,
        sha256: "ab77dcb6a17fd2b4b0d0ecf1534f6b1147ab28dbabcd6e5a4c4340bdd5eeb4e3",
        codes: &[
            "ar",
            "ar-EG",
            "ar-Levantine",
            "ar-Gulf",
            "ar-IQ",
            "ar-MA",
            "ar-DZ",
            "ar-TN",
            "ar-LY",
            "ar-SD",
            "ar-YE",
            "ar-MR",
        ],
    },
    ModelFile {
        file: "be.tzf.gz",
        bytes: 36_771_925,
        sha256: "550c75a2e67f7d9a8f9a294a30d174ea3d4e6823035ce7905581f034c406f744",
        codes: &["be"],
    },
    ModelFile {
        file: "bg-sr-hr-bs-sl-mk.tzf.gz",
        bytes: 36_792_910,
        sha256: "5a0818f88129b4ca15a6e5684901329a056661d9b8b8025d69ac8bb242d9d189",
        codes: &["bg", "sr", "sr_latn", "hr", "bs", "sl", "mk"],
    },
    ModelFile {
        file: "el.tzf.gz",
        bytes: 35_845_004,
        sha256: "d3f8672c1908d2bcc34c92ee33b32ea89deea0c0e94559b923d5b4a7f3cc2361",
        codes: &["el"],
    },
    ModelFile {
        file: "fr-de.tzf.gz",
        bytes: 32_274_593,
        sha256: "bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226",
        codes: &["fr", "de"],
    },
    ModelFile {
        file: "gu-bn-pa-si-or-as.tzf.gz",
        bytes: 38_290_793,
        sha256: "5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d",
        codes: &["gu", "bn", "pa", "si", "or", "as"],
    },
    ModelFile {
        file: "he.tzf.gz",
        bytes: 37_799_563,
        sha256: "dcda824d137c690816796803af6dfccaab82beb3a1d9387e446803b12aa2d365",
        codes: &["he"],
    },
    ModelFile {
        file: "hi-mr-ur.tzf.gz",
        bytes: 31_845_582,
        sha256: "e3e961db0dfb0fc7508b70015280a1e7aae97d5a458840ca08b7d475e59a94ed",
        codes: &["hi", "hi-Deva", "mr", "mr-Deva", "ur"],
    },
    ModelFile {
        file: "hu-fi-et.tzf.gz",
        bytes: 37_774_766,
        sha256: "1a9748a89206e1dd0d34111d36e9c26e6ce81118da9258287601adcaaebca353",
        codes: &["hu", "fi", "et"],
    },
    ModelFile {
        file: "id-ms.tzf.gz",
        bytes: 31_307_736,
        sha256: "5f4dc3a9a59b4ffbac3dfcef3cbd487c1859cb3967f38c1400e7a85230ae7eac",
        codes: &["id", "ms"],
    },
    ModelFile {
        file: "ja.tzf.gz",
        bytes: 38_764_152,
        sha256: "a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7",
        codes: &["ja", "ja-Hira", "ja-Kana"],
    },
    ModelFile {
        file: "ka-hy.tzf.gz",
        bytes: 36_813_389,
        sha256: "28977ea8f4dae34968e1bc8f717dc8c34773fdbad97e5991c4fa369e22e5d73b",
        codes: &["ka", "hy"],
    },
    ModelFile {
        file: "kk-ky.tzf.gz",
        bytes: 37_766_858,
        sha256: "9af0bc3bb49824d7c5e02a9f81118b19d5d8984af75479a8ab18e8e0ccc7bd12",
        codes: &["kk", "ky"],
    },
    ModelFile {
        file: "ko.tzf.gz",
        bytes: 37_771_646,
        sha256: "90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0",
        codes: &["ko"],
    },
    ModelFile {
        file: "ku.tzf.gz",
        bytes: 36_787_158,
        sha256: "142e1985f19571e75761fecd7d40d27d67f6c21090e4245cdebbb28205b08ae8",
        codes: &["ku-Kurmanji", "ku-Sorani"],
    },
    ModelFile {
        file: "lt-lv.tzf.gz",
        bytes: 36_807_639,
        sha256: "908d833e27a77289c20ff114b9567e45836d33eb7b79af037df649906b7d6991",
        codes: &["lt", "lv"],
    },
    ModelFile {
        file: "mn.tzf.gz",
        bytes: 36_715_471,
        sha256: "4ad0c074a4996f2e7de27a96504b5967fb53dc218b1c701c7c7b34d87f50f295",
        codes: &["mn"],
    },
    ModelFile {
        file: "my.tzf.gz",
        bytes: 35_838_550,
        sha256: "d0deec7b8c745e5f66424c3b98e745d300b0c5f881372a040216dfcbdffda7ce",
        codes: &["my"],
    },
    ModelFile {
        file: "nl-sv-no-da-is-af.tzf.gz",
        bytes: 38_278_216,
        sha256: "f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234",
        codes: &["nl", "sv", "no-Bokmål", "no-Nynorsk", "da", "is", "af"],
    },
    ModelFile {
        file: "pl-cs-sk.tzf.gz",
        bytes: 31_813_763,
        sha256: "66ecf9a7b787e9dc77e8b1eb56357e38f309101ea8c531825b34961f8da891fd",
        codes: &["pl", "cs", "sk"],
    },
    ModelFile {
        file: "ro-sq.tzf.gz",
        bytes: 36_809_390,
        sha256: "3ded1e7a2330cf38ebabbf1521d90f91ab6f3c32fbf01be009910fc190546d91",
        codes: &["ro", "sq"],
    },
    ModelFile {
        file: "ta-te-kn-ml.tzf.gz",
        bytes: 38_749_394,
        sha256: "650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853",
        codes: &["ta", "te", "kn", "ml"],
    },
    ModelFile {
        file: "tg.tzf.gz",
        bytes: 36_742_394,
        sha256: "362f72d70df36b7c7dfeb78b440165d2c3035468dcb39eed0997aa371ebe2f69",
        codes: &["tg"],
    },
    ModelFile {
        file: "th-lo.tzf.gz",
        bytes: 36_804_870,
        sha256: "0293cfe94a3a344c308365e348570427d6436f7bcc737da961d69eedc4c2b7d8",
        codes: &["th", "lo"],
    },
    ModelFile {
        file: "tk.tzf.gz",
        bytes: 36_778_359,
        sha256: "17c8a03f92f6a80f3d20536fea81b685b8fe801f7b2226c767cf0f27fb27c967",
        codes: &["tk"],
    },
    ModelFile {
        file: "tr-az.tzf.gz",
        bytes: 31_313_496,
        sha256: "8c24de3262e4615cb0734a32be7ebf9e48eaddf60d9a9bfd4f95d16bb0691a78",
        codes: &["tr", "az"],
    },
    ModelFile {
        file: "tt-ba.tzf.gz",
        bytes: 37_754_681,
        sha256: "3417ec872ce7cd9fff0935534a01d788d05b66d5c3e1b6c84f2b46d020442052",
        codes: &["tt", "ba"],
    },
    ModelFile {
        file: "uz.tzf.gz",
        bytes: 34_192_838,
        sha256: "28593eb4d94907077162a508c3953913e25ee1ae7e1c49888812e86e4a955546",
        codes: &["en", "uz-Latn", "uz-Latin-Russian", "uz-Cyrl"],
    },
    ModelFile {
        file: "vi.tzf.gz",
        bytes: 36_794_068,
        sha256: "57435cb0ccc03aabd571b15fe550dcb5474f7abc75d4e7f541aaa7d5cf6d25fe",
        codes: &["vi"],
    },
    ModelFile {
        file: "yue.tzf.gz",
        bytes: 39_728_127,
        sha256: "8e7cce5aed5c546930259bb7f0eb5073b72194c2a403775b5b30e00c32fec29e",
        codes: &["yue"],
    },
    ModelFile {
        file: "zh.tzf.gz",
        bytes: 37_248_428,
        sha256: "533cd1ccf30fc6f4e0308dfa81f80f0323bacc51a927c1850a24e7a8e176bb59",
        codes: &["zh-Hans", "zh-Hant"],
    },
];
