#!/usr/bin/env python3
"""
Popbook 北师大版小学数学 12 册教材清查、跨版次对齐与高清切片流水线
====================================================================
依赖本机 macOS 原生 PDFKit + Apple Vision (`pipeline/pdf_engine.swift`)，零第三方 Python 包依赖。

用法示例：
  1. 扫描校验全部 12 册教材并生成结构化清单与覆盖图谱报告：
     python3 pipeline/bsdb_pipeline.py build-manifest

  2. 对指定册次按「印刷页码」自动换算 PDF 页并裁剪高清母题切片：
     python3 pipeline/bsdb_pipeline.py slice 3B --print-page 68 \
       --crop 0.04,0.08,0.88,0.59 \
       --out public/textbook_slices/bsdb_3b_p68_unfold_cube_box.png

  3. 对任意册次页码范围执行中文 OCR 抽检：
     python3 pipeline/bsdb_pipeline.py ocr 4A --pages 79-84
"""

from __future__ import annotations
import argparse
import hashlib
import json
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

PIPELINE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = PIPELINE_DIR.parent
DEFAULT_CORPUS_DIR = Path("/Users/josen/Desktop/小学教材/数学/北师大版")
SWIFT_SRC = PIPELINE_DIR / "pdf_engine.swift"
ENGINE_BIN = Path("/tmp/popbook_pdf_engine")


def ensure_pdf_engine() -> Path:
    """Compile pdf_engine.swift via macOS swiftc if binary is missing or older than source."""
    if not ENGINE_BIN.exists() or ENGINE_BIN.stat().st_mtime < SWIFT_SRC.stat().st_mtime:
        subprocess.run(
            ["swiftc", "-O", str(SWIFT_SRC), "-o", str(ENGINE_BIN)],
            check=True,
        )
    return ENGINE_BIN


# 经 PDF 逐册目录页、后记页与正文页头 Vision OCR 实测核验的 12 册权威元数据
BOOKS_SPEC: List[Dict[str, Any]] = [
    {
        "bookId": "1A",
        "order": 1,
        "grade": "一年级",
        "gradeNum": 1,
        "semester": "上册",
        "filename": "一年级上册_现有来源.pdf",
        "sourceType": "下载版完整PDF",
        "sourceUrl": "https://keben.app/book/0061",
        "expectedPdfPages": 93,
        "curriculumStandard": "2022年版新课标（新世纪第5版）",
        "editionLabel": "2024秋首印/2025印次新课标版",
        "chiefEditors": ["刘坚", "刘可钦"],
        "pdfPageOffsetFromPrint": 4,
        "offsetNote": "PDF P1封面、P2扉页、P3致小朋友、P4-P5目录，PDF P6 = 印刷第2页（pdf_page = print_page + 4）",
        "completenessNote": "完整（含封面、目录、正文至总复习及第5版后记）",
        "units": [
            {"unitNo": 0, "title": "我上学啦", "printStart": 2},
            {"unitNo": 1, "title": "第一单元 生活中的数", "printStart": 12},
            {"unitNo": 2, "title": "第二单元 5以内数加与减", "printStart": 29},
            {"unitNo": 3, "title": "第三单元 整理与分类", "printStart": 43},
            {"unitNo": 4, "title": "第四单元 10以内数加与减", "printStart": 48},
            {"unitNo": 5, "title": "第五单元 有趣的立体图形", "printStart": 72},
            {"unitNo": 99, "title": "总复习", "printStart": 81},
        ],
    },
    {
        "bookId": "1B",
        "order": 2,
        "grade": "一年级",
        "gradeNum": 1,
        "semester": "下册",
        "filename": "一年级下册_现有来源.pdf",
        "sourceType": "下载版完整PDF",
        "sourceUrl": "https://keben.app/book/0062",
        "expectedPdfPages": 104,
        "curriculumStandard": "2022年版新课标（新世纪第5版）",
        "editionLabel": "2025春新课标版（2024审定）",
        "chiefEditors": ["刘坚", "张红"],
        "pdfPageOffsetFromPrint": 4,
        "offsetNote": "PDF P4-P5目录，PDF P6 = 印刷第2页（pdf_page = print_page + 4）",
        "completenessNote": "完整（含封面、目录、正文至总复习及第5版后记）",
        "units": [
            {"unitNo": 1, "title": "第一单元 20以内数与加法", "printStart": 2},
            {"unitNo": 2, "title": "第二单元 图形大变身（一）", "printStart": 18},
            {"unitNo": 3, "title": "第三单元 20以内数与减法", "printStart": 27},
            {"unitNo": 4, "title": "第四单元 100以内数的认识", "printStart": 44},
            {"unitNo": 5, "title": "第五单元 100以内数加与减（一）", "printStart": 62},
            {"unitNo": 6, "title": "第六单元 有趣的平面图形（一）", "printStart": 76},
            {"unitNo": 99, "title": "总复习", "printStart": 90},
        ],
    },
    {
        "bookId": "2A",
        "order": 3,
        "grade": "二年级",
        "gradeNum": 2,
        "semester": "上册",
        "filename": "二年级上册_现有来源.pdf",
        "sourceType": "在线阅读页合成PDF",
        "sourceUrl": "https://www.ai2book.com/diandu/book/45803",
        "expectedPdfPages": 103,
        "curriculumStandard": "2022年版新课标（新世纪第5版）",
        "editionLabel": "2025秋新课标版（封面标2024审定）",
        "chiefEditors": ["刘坚"],
        "pdfPageOffsetFromPrint": 0,
        "offsetNote": "在线合成版无前置目录版权页，PDF P1封面，PDF P2起 = 印刷第2页（pdf_page = print_page）",
        "completenessNote": "正文至P103总复习齐全；无独立前置目录与书末附页，待纸质同印次复核目录页",
        "units": [
            {"unitNo": 1, "title": "第一单元 100以内数加与减（二）", "printStart": 2},
            {"unitNo": 2, "title": "第二单元 测量（一）", "printStart": 20},
            {"unitNo": 3, "title": "第三单元 数一数与乘法", "printStart": 30},
            {"unitNo": 4, "title": "第四单元 乘法口诀（一）", "printStart": 43},
            {"unitNo": 5, "title": "第五单元 分一分与除法", "printStart": 56},
            {"unitNo": 6, "title": "第六单元 图形的运动（一）（折一折，做一做）", "printStart": 72},
            {"unitNo": 7, "title": "第七单元 乘法口诀（二）", "printStart": 77},
            {"unitNo": 8, "title": "第八单元 乘除法的应用（一）", "printStart": 87},
            {"unitNo": 99, "title": "总复习", "printStart": 98},
        ],
    },
    {
        "bookId": "2B",
        "order": 4,
        "grade": "二年级",
        "gradeNum": 2,
        "semester": "下册",
        "filename": "二年级下册_现有来源.pdf",
        "sourceType": "在线阅读页合成PDF",
        "sourceUrl": "https://www.ai2book.com/diandu/book/45839",
        "expectedPdfPages": 93,
        "curriculumStandard": "2022年版新课标（新世纪第5版）",
        "editionLabel": "2026春新课标读本（封面标2024审定）",
        "chiefEditors": ["刘坚"],
        "pdfPageOffsetFromPrint": 0,
        "offsetNote": "PDF P1封面，PDF P2起 = 印刷第2页（pdf_page = print_page）",
        "completenessNote": "正文至P93总复习齐全；无独立前置目录与附页",
        "units": [
            {"unitNo": 1, "title": "第一单元 100以内数加与减（三）", "printStart": 2},
            {"unitNo": 2, "title": "第二单元 图形大变身（二）（折方凳水杯/拆折长方体盒）", "printStart": 10},
            {"unitNo": 3, "title": "第三单元 除法的应用", "printStart": 16},
            {"unitNo": 4, "title": "第四单元 生活中的大数", "printStart": 32},
            {"unitNo": 5, "title": "第五单元 有趣的平面图形（二）", "printStart": 52},
            {"unitNo": 6, "title": "第六单元 大数加与减（一）", "printStart": 62},
            {"unitNo": 7, "title": "第七单元 分类", "printStart": 79},
            {"unitNo": 99, "title": "总复习", "printStart": 88},
        ],
    },
    {
        "bookId": "3A",
        "order": 5,
        "grade": "三年级",
        "gradeNum": 3,
        "semester": "上册",
        "filename": "三年级上册_现有来源.pdf",
        "sourceType": "在线阅读页合成PDF",
        "sourceUrl": "https://www.ai2book.com/diandu/book/45798",
        "expectedPdfPages": 105,
        "curriculumStandard": "2022年版新课标（新世纪第5版）",
        "editionLabel": "2025秋新课标版",
        "chiefEditors": ["刘坚"],
        "pdfPageOffsetFromPrint": 0,
        "offsetNote": "PDF P1封面，PDF P2起 = 印刷第2页（pdf_page = print_page）",
        "completenessNote": "正文至P105总复习齐全；无独立前置目录与附页",
        "units": [
            {"unitNo": 1, "title": "第一单元 混合运算", "printStart": 2},
            {"unitNo": 2, "title": "第二单元 测量（二）", "printStart": 13},
            {"unitNo": 3, "title": "第三单元 大数加与减（二）", "printStart": 28},
            {"unitNo": 4, "title": "第四单元 我们生活的空间（一）（看一看）", "printStart": 41},
            {"unitNo": 5, "title": "第五单元 认识图形（认识角/长方形正方形）", "printStart": 49},
            {"unitNo": 6, "title": "第六单元 乘除法的应用（二）", "printStart": 64},
            {"unitNo": 7, "title": "第七单元 认识小数", "printStart": 75},
            {"unitNo": 8, "title": "第八单元 调查与记录", "printStart": 90},
            {"unitNo": 99, "title": "总复习", "printStart": 99},
        ],
    },
    {
        "bookId": "3B",
        "order": 6,
        "grade": "三年级",
        "gradeNum": 3,
        "semester": "下册",
        "filename": "三年级下册_现有来源.pdf",
        "sourceType": "在线阅读页合成PDF",
        "sourceUrl": "https://www.ai2book.com/diandu/book/45844",
        "expectedPdfPages": 96,
        "curriculumStandard": "2022年版新课标（新世纪第5版）",
        "editionLabel": "2026春新课标读本",
        "chiefEditors": ["刘坚"],
        "pdfPageOffsetFromPrint": 0,
        "offsetNote": "PDF P1封面，PDF P2起 = 印刷第2页（pdf_page = print_page）",
        "completenessNote": "正文至P96总复习齐全；无独立前置目录与附页",
        "units": [
            {"unitNo": 1, "title": "第一单元 整数乘法（一）", "printStart": 2},
            {"unitNo": 2, "title": "第二单元 图形的运动（二）（轴对称一/二、平移和旋转）", "printStart": 20},
            {"unitNo": 3, "title": "第三单元 周长", "printStart": 33},
            {"unitNo": 4, "title": "第四单元 整数除法（一）", "printStart": 48},
            {"unitNo": 5, "title": "第五单元 动手做（拆盒子/正方体展开图）", "printStart": 67},
            {"unitNo": 6, "title": "第六单元 关系与规律", "printStart": 74},
            {"unitNo": 7, "title": "第七单元 数据的整理与表示", "printStart": 80},
            {"unitNo": 99, "title": "总复习", "printStart": 90},
        ],
    },
    {
        "bookId": "4A",
        "order": 7,
        "grade": "四年级",
        "gradeNum": 4,
        "semester": "上册",
        "filename": "四年级上册_现有来源.pdf",
        "sourceType": "在线阅读页合成PDF",
        "sourceUrl": "https://www.ai2book.com/diandu/book/45888",
        "expectedPdfPages": 109,
        "curriculumStandard": "2022年版新课标（新世纪第5版）",
        "editionLabel": "2026秋新课标读本",
        "chiefEditors": ["刘坚"],
        "pdfPageOffsetFromPrint": 0,
        "offsetNote": "PDF P1封面，PDF P2起 = 印刷第2页（pdf_page = print_page）",
        "completenessNote": "正文至P109总复习齐全；无独立前置目录与附页",
        "units": [
            {"unitNo": 1, "title": "第一单元 认识更大的数", "printStart": 2},
            {"unitNo": 2, "title": "第二单元 线与角（平移与平行/旋转与角）", "printStart": 23},
            {"unitNo": 3, "title": "第三单元 整数乘法（二）", "printStart": 39},
            {"unitNo": 4, "title": "第四单元 我们生活的空间（二）（观察的范围）", "printStart": 58},
            {"unitNo": 5, "title": "第五单元 运算律", "printStart": 63},
            {"unitNo": 6, "title": "第六单元 图形的奥秘（切开立体图形/搭建立体大楼/翻滚正方体）", "printStart": 79},
            {"unitNo": 7, "title": "第七单元 运用数量关系解决问题（速度路程/相遇问题）", "printStart": 85},
            {"unitNo": 8, "title": "第八单元 数据的表示和分析（一）", "printStart": 94},
            {"unitNo": 99, "title": "总复习", "printStart": 102},
        ],
    },
    {
        "bookId": "4B",
        "order": 8,
        "grade": "四年级",
        "gradeNum": 4,
        "semester": "下册",
        "filename": "四年级下册_现有来源.pdf",
        "sourceType": "下载版完整PDF",
        "sourceUrl": "https://keben.app/book/0068",
        "expectedPdfPages": 117,
        "curriculumStandard": "2011年版课标（新世纪第4版·教育部2013审定）",
        "editionLabel": "2013审定版（现行过渡下册，待2027春替换）",
        "chiefEditors": ["刘坚", "孔企平", "张丹", "华应龙", "黄利华", "赵艳辉"],
        "pdfPageOffsetFromPrint": 4,
        "offsetNote": "PDF P4-P5目录，PDF P6 = 印刷第2页（pdf_page = print_page + 4）",
        "completenessNote": "完整（含封面、目录、附页及第4版后记）；注意与2026秋五上存在跨版次过渡重叠（字母表示数/小数）",
        "units": [
            {"unitNo": 1, "title": "第一单元 小数的意义和加减法", "printStart": 2},
            {"unitNo": 2, "title": "第二单元 认识三角形和四边形", "printStart": 20},
            {"unitNo": 3, "title": "第三单元 小数乘法", "printStart": 33},
            {"unitNo": 4, "title": "第四单元 观察物体", "printStart": 53},
            {"unitNo": 5, "title": "第五单元 认识方程（字母表示数/等量关系/天平）", "printStart": 61},
            {"unitNo": 90, "title": "数学好玩（密铺/奥运中的数学/优化）", "printStart": 76},
            {"unitNo": 6, "title": "第六单元 数据的表示和分析", "printStart": 83},
            {"unitNo": 99, "title": "总复习", "printStart": 96},
        ],
    },
    {
        "bookId": "5A",
        "order": 9,
        "grade": "五年级",
        "gradeNum": 5,
        "semester": "上册",
        "filename": "五年级上册_现有来源.pdf",
        "sourceType": "在线阅读页合成PDF",
        "sourceUrl": "https://www.ai2book.com/diandu/book/45885",
        "expectedPdfPages": 112,
        "curriculumStandard": "2022年版新课标（新世纪第5版）",
        "editionLabel": "2026秋新课标读本（缺P113起总复习）",
        "chiefEditors": ["刘坚"],
        "pdfPageOffsetFromPrint": 0,
        "offsetNote": "PDF P1封面，PDF P2起 = 印刷第2页（pdf_page = print_page）",
        "completenessNote": "⚠️ 待复核：最后一页为印刷P112，缺P113起的总复习；另外部目录所列“了解尺规作图”未在本在线版第二单元出现，需核对2026秋纸质印次",
        "units": [
            {"unitNo": 1, "title": "第一单元 小数的再认识和加减法", "printStart": 2},
            {"unitNo": 2, "title": "第二单元 三角形的再认识", "printStart": 21},
            {"unitNo": 3, "title": "第三单元 小数乘法", "printStart": 35},
            {"unitNo": 4, "title": "第四单元 用字母表示（一）（含天平等式规律）", "printStart": 50},
            {"unitNo": 5, "title": "第五单元 多边形的面积（割补平移/底和高）", "printStart": 60},
            {"unitNo": 6, "title": "第六单元 图形的位置与运动（一）（数对与方格平移）", "printStart": 82},
            {"unitNo": 7, "title": "第七单元 倍数与因数", "printStart": 89},
            {"unitNo": 8, "title": "第八单元 可能性", "printStart": 102},
        ],
    },
    {
        "bookId": "5B",
        "order": 10,
        "grade": "五年级",
        "gradeNum": 5,
        "semester": "下册",
        "filename": "五年级下册_现有来源.pdf",
        "sourceType": "下载版完整PDF",
        "sourceUrl": "https://keben.app/book/0070",
        "expectedPdfPages": 112,
        "curriculumStandard": "2011年版课标（新世纪第4版·教育部2013审定）",
        "editionLabel": "2013审定版（现行五下，待2027春替换）",
        "chiefEditors": ["刘坚", "孔企平", "张丹", "位惠女", "陶文中"],
        "pdfPageOffsetFromPrint": 4,
        "offsetNote": "PDF P4-P5目录，PDF P6 = 印刷第2页（pdf_page = print_page + 4）；如印刷P14对应PDF P18，印刷P71对应PDF P75",
        "completenessNote": "完整（含封面、目录、附页及第4版后记）",
        "units": [
            {"unitNo": 1, "title": "第一单元 分数加减法（折纸通分）", "printStart": 2},
            {"unitNo": 2, "title": "第二单元 长方体（一）（长方体的认识/展开与折叠/表面积/露在外面的面）", "printStart": 11},
            {"unitNo": 3, "title": "第三单元 分数乘法", "printStart": 22},
            {"unitNo": 4, "title": "第四单元 长方体（二）（体积与容积/体积单位）", "printStart": 36},
            {"unitNo": 5, "title": "第五单元 分数除法", "printStart": 55},
            {"unitNo": 6, "title": "第六单元 确定位置", "printStart": 65},
            {"unitNo": 7, "title": "第七单元 用方程解决问题（邮票的张数/相遇问题）", "printStart": 69},
            {"unitNo": 90, "title": "数学好玩（象征性长跑/有趣的折叠/包装的学问）", "printStart": 75},
            {"unitNo": 8, "title": "第八单元 数据的表示和分析", "printStart": 82},
            {"unitNo": 99, "title": "总复习", "printStart": 92},
        ],
    },
    {
        "bookId": "6A",
        "order": 11,
        "grade": "六年级",
        "gradeNum": 6,
        "semester": "上册",
        "filename": "六年级上册_现有来源.pdf",
        "sourceType": "在线阅读页合成PDF",
        "sourceUrl": "https://www.ai2book.com/diandu/book/45896",
        "expectedPdfPages": 115,
        "curriculumStandard": "2022年版新课标（新世纪第5版）",
        "editionLabel": "2026秋新课标读本",
        "chiefEditors": ["刘坚"],
        "pdfPageOffsetFromPrint": 0,
        "offsetNote": "PDF P1封面，PDF P2起 = 印刷第2页（pdf_page = print_page）",
        "completenessNote": "正文至P115总复习齐全；无独立前置目录与附页",
        "units": [
            {"unitNo": 1, "title": "第一单元 分数除法（一）", "printStart": 2},
            {"unitNo": 2, "title": "第二单元 圆（圆的认识/轴对称/周长滚动/面积割补）", "printStart": 11},
            {"unitNo": 3, "title": "第三单元 用字母表示（二）", "printStart": 33},
            {"unitNo": 4, "title": "第四单元 分数的应用", "printStart": 49},
            {"unitNo": 5, "title": "第五单元 比的认识", "printStart": 57},
            {"unitNo": 6, "title": "第六单元 确定位置（方向角与路线）", "printStart": 67},
            {"unitNo": 90, "title": "数学好玩（五子棋）", "printStart": 73},
            {"unitNo": 7, "title": "第七单元 百分数的认识与应用（一）", "printStart": 75},
            {"unitNo": 8, "title": "第八单元 有趣的投影（立体投影与6积木三视图反推）", "printStart": 86},
            {"unitNo": 9, "title": "第九单元 数据的表示和分析（三）", "printStart": 91},
            {"unitNo": 99, "title": "总复习", "printStart": 108},
        ],
    },
    {
        "bookId": "6B",
        "order": 12,
        "grade": "六年级",
        "gradeNum": 6,
        "semester": "下册",
        "filename": "六年级下册_现有来源.pdf",
        "sourceType": "下载版完整PDF",
        "sourceUrl": "https://keben.app/book/0072",
        "expectedPdfPages": 120,
        "curriculumStandard": "2011年版课标（新世纪第4版·教育部2013审定）",
        "editionLabel": "2013审定版（现行六下，待2027春替换）",
        "chiefEditors": ["刘坚", "孔企平", "张丹", "朱德江", "朱育红"],
        "pdfPageOffsetFromPrint": 4,
        "offsetNote": "PDF P4-P5目录，PDF P6 = 印刷第2页（pdf_page = print_page + 4）",
        "completenessNote": "完整（含封面、目录、附页及第4版后记）",
        "units": [
            {"unitNo": 1, "title": "第一单元 圆柱与圆锥（面的旋转/表面积展开/体积推导）", "printStart": 2},
            {"unitNo": 2, "title": "第二单元 比例", "printStart": 16},
            {"unitNo": 3, "title": "第三单元 图形的运动（旋转90°/轴对称平移综合还原）", "printStart": 28},
            {"unitNo": 4, "title": "第四单元 正比例与反比例", "printStart": 39},
            {"unitNo": 90, "title": "数学好玩（绘制校园平面图/神奇的莫比乌斯带/可爱的小猫）", "printStart": 51},
            {"unitNo": 99, "title": "总复习", "printStart": 63},
        ],
    },
]

CROSS_EDITION_MIGRATIONS: List[Dict[str, Any]] = [
    {
        "topic": "正方体/长方体展开与折叠（拆盒子）",
        "edition2013": "五年级下册 第二单元《长方体（一）· 展开与折叠》（印刷P14，PDF P18）",
        "edition2024_2026": "二年级下册 第二单元《图形大变身（二）》（P10~P15 初识拆折盒子）+ 三年级下册 第五单元《动手做 · 拆盒子》（P67~P73 专章剪棱展开正方体/长方体）",
        "popbookImpact": "同一套 CUBE_NET_FOLD 3D 铰链折叠引擎可跨学段同时服务二下/三下（直观剪开合拢）与五下（相对面编号推理），必须用 canonical_items 与 textbook_mappings 解耦存储。",
    },
    {
        "topic": "相遇与直线行程问题",
        "edition2013": "四年级上册 第六单元《除法 · 路程时间速度》+ 五年级下册 第七单元《用方程解决问题 · 相遇问题》（印刷P71，PDF P75，840m 淘气笑笑列方程）",
        "edition2024_2026": "四年级上册 第七单元《运用数量关系解决问题 · 相遇问题》（P91~P93《九章算术》两蔓相遇算术解法 + P105 环卫工300m相向清扫）",
        "popbookImpact": "LINEAR_MOTION 引擎在四上侧重“每单位时间速度和（5+10=15寸/日）”算术线段直观，在五下侧重“70x+50x=840”代数等量关系，播放器分幕完美共用。",
    },
    {
        "topic": "立体图形切截面、叠放与翻滚留印",
        "edition2013": "分散于六下《圆柱与圆锥》练习题及五下《露在外面的面》，无独立切面专章",
        "edition2024_2026": "四年级上册 新增第六单元《图形的奥秘》（P79-P80 切开立体图形、P81-P82 搭建立体大楼、P83-P84 翻滚正方体）",
        "popbookImpact": "2022新课标重磅强化空间观念！SOLID_SLICE 引擎直接命中四上P79真题，二期扩展 VOXEL_STACK（搭大楼）与 CUBE_ROLL_STAMP（翻滚正方体）即可吃透整章。",
    },
    {
        "topic": "轴对称、折纸剪纸与方格平移",
        "edition2013": "二上《折一折做一做》、三下《图形的运动》、五上 第二单元《轴对称再认识与平移》",
        "edition2024_2026": "二上 第六单元《图形的运动（一）》（P72）→ 三下 第二单元《图形的运动（二）》（P20-P32 轴对称一/二、折纸剪孔、平移旋转）→ 五上 第六单元《图形的位置与运动（一）》（P82-P88 数对+方格平移）",
        "popbookImpact": "GRID_FOLD_2D3D 首版拍题引擎直接覆盖二上、三下及老版五上的全部轴对称折纸/剪孔/方格落点核心母题。",
    },
    {
        "topic": "观察物体、盲区射线与立体投影",
        "edition2013": "三上《观察物体》、四下 第四单元《观察物体》（P53 4积木三视图）、六上 第三单元《观察物体》（5积木+观察范围）",
        "edition2024_2026": "三上 第四单元《我们生活的空间（一）》（P41）→ 四上 第四单元《我们生活的空间（二）· 观察的范围》（P58）→ 六上 第八单元《有趣的投影》（P86-P90 立体投影与6积木三视图）",
        "popbookImpact": "二期统一构建 3D 积木多视角正交相机（VOXEL_VIEW_3D）与视锥遮挡射线舞台即可贯通三、四、六年级。",
    },
    {
        "topic": "过渡期上下册跨版次共存现象（字母表示数/小数/分数除法）",
        "edition2013": "四下含《小数意义/小数乘法/认识方程（字母表示数）》，五下含《分数除法》",
        "edition2024_2026": "2026秋五上收录《小数的再认识/小数乘法/用字母表示（一）》，2026秋六上收录《分数除法（一）/用字母表示（二）》",
        "popbookImpact": "在2027春新课标四下、五下、六下正式出版前，教材动画库需按学生实际就读印次展示对应目录标签，避免四下与五上重复推荐。",
    },
]

CANDIDATE_MOTHER_PROBLEMS: List[Dict[str, Any]] = [
    {
        "id": "bsdb_2a_p72_sym_fold",
        "phase": "Phase 1（首版已支持引擎）",
        "engineType": "GRID_FOLD_2D3D",
        "bookId": "2A",
        "edition": "2025秋新课标版",
        "unit": "第六单元 图形的运动（一）",
        "lesson": "折一折，做一做",
        "printPage": 72,
        "pdfPage": 72,
        "sliceAsset": "/textbook_slices/bsdb_2a_p72_sym_fold.png",
        "why3DOr2D": "3D对折+对称半图剪裁展开，帮低年级学生建立“折痕即对称轴”的第一直觉。",
    },
    {
        "id": "bsdb_3b_p22_fold_cut",
        "phase": "Phase 1（首版样板已上线）",
        "engineType": "GRID_FOLD_2D3D",
        "bookId": "3B",
        "edition": "2026春新课标读本",
        "unit": "第二单元 图形的运动（二）",
        "lesson": "轴对称（二）",
        "printPage": 22,
        "pdfPage": 22,
        "sliceAsset": "/textbook_slices/bsdb_3b_p22_fold_cut.png",
        "why3DOr2D": "3D 180°掀开平铺，直观区分“靠外边缘孔”与“紧贴折痕孔”的对称距离。",
    },
    {
        "id": "bsdb_3b_p68_unfold_cube_box",
        "phase": "Phase 1（首版已支持引擎）",
        "engineType": "CUBE_NET_FOLD",
        "bookId": "3B",
        "edition": "2026春新课标读本",
        "unit": "第五单元 动手做",
        "lesson": "拆盒子 · 试一试（正方体展开）",
        "printPage": 68,
        "pdfPage": 68,
        "sliceAsset": "/textbook_slices/bsdb_3b_p68_unfold_cube_box.png",
        "why3DOr2D": "2022新课标前移至三年级的核心难点：剪开7条棱展开成6连方，3D铰链正反可逆演示。",
    },
    {
        "id": "bsdb_5b_p14_cube_net",
        "phase": "Phase 1（首版样板已上线）",
        "engineType": "CUBE_NET_FOLD",
        "bookId": "5B",
        "edition": "2013审定版",
        "unit": "第二单元 长方体（一）",
        "lesson": "展开与折叠",
        "printPage": 14,
        "pdfPage": 18,
        "sliceAsset": "/textbook_slices/bsdb_5b_p14_cube_net.png",
        "why3DOr2D": "1~6号面围合正方体找3组平行相对面（1⇔5、2⇔4、3⇔6）及凹字/田字重叠撞车反例。",
    },
    {
        "id": "bsdb_4a_p79_solid_slice",
        "phase": "Phase 1（首版样板已上线）",
        "engineType": "SOLID_SLICE",
        "bookId": "4A",
        "edition": "2026秋新课标读本",
        "unit": "第六单元 图形的奥秘",
        "lesson": "切开立体图形",
        "printPage": 79,
        "pdfPage": 79,
        "sliceAsset": "/textbook_slices/bsdb_4a_p79_solid_slice.png",
        "why3DOr2D": "圆柱横切（圆）、竖切（长方形）、斜切（椭圆/截口椭圆）3D切刀与2D法向截面同源联动。",
    },
    {
        "id": "bsdb_4a_p92_jiuzhang_meet",
        "phase": "Phase 1（首版已支持引擎）",
        "engineType": "LINEAR_MOTION",
        "bookId": "4A",
        "edition": "2026秋新课标读本",
        "unit": "第七单元 运用数量关系解决问题",
        "lesson": "相遇问题（九章算术两蔓相遇）",
        "printPage": 92,
        "pdfPage": 92,
        "sliceAsset": "/textbook_slices/bsdb_4a_p92_jiuzhang_meet.png",
        "why3DOr2D": "90寸高墙瓜蔓5寸/日与葫芦蔓10寸/日相向生长，按日步进展示速度和15寸/日与6日相遇。",
    },
    {
        "id": "bsdb_5b_p71_meet_840",
        "phase": "Phase 1（首版样板已上线）",
        "engineType": "LINEAR_MOTION",
        "bookId": "5B",
        "edition": "2013审定版",
        "unit": "第七单元 用方程解决问题",
        "lesson": "相遇问题（淘气与笑笑840m）",
        "printPage": 71,
        "pdfPage": 75,
        "sliceAsset": "/textbook_slices/bsdb_5b_p71_meet_840.png",
        "why3DOr2D": "人物位移、地标（中点420m/邮局490m）、底部距离条与方程70x+50x=840同源同步。",
    },
    {
        "id": "bsdb_1b_p18_solid_stamp",
        "phase": "Phase 2（二期3D触面滚印扩展）",
        "engineType": "SOLID_STAMP_ROLL (Planned)",
        "bookId": "1B",
        "edition": "2025春新课标版",
        "unit": "第二单元 图形大变身（一）",
        "lesson": "做一做（立体图形印平面脚印）",
        "printPage": 18,
        "pdfPage": 22,
        "sliceAsset": None,
        "why3DOr2D": "说明书第4节规划：长方体、正方体、圆柱、三棱柱触面盖印得到长方形、圆、三角形。",
    },
    {
        "id": "bsdb_4a_p83_roll_cube",
        "phase": "Phase 2（二期3D滚印扩展）",
        "engineType": "CUBE_ROLL_STAMP (Planned)",
        "bookId": "4A",
        "edition": "2026秋新课标读本",
        "unit": "第六单元 图形的奥秘",
        "lesson": "翻滚正方体",
        "printPage": 83,
        "pdfPage": 83,
        "sliceAsset": "/textbook_slices/bsdb_4a_p83_roll_cube.png",
        "why3DOr2D": "3D刚体绕底棱连续90°翻滚并在数轴格子留印（2, 6, 10, 14...周期4），纯靠脑想极易出错。",
    },
    {
        "id": "bsdb_4a_p81_voxel_building",
        "phase": "Phase 2（二期3D积木与三视图扩展）",
        "engineType": "VOXEL_VIEW_3D (Planned)",
        "bookId": "4A",
        "edition": "2026秋新课标读本",
        "unit": "第六单元 图形的奥秘 / 四下观察物体 / 六上有趣的投影",
        "lesson": "搭建立体大楼 & 三视图反推（4A P81 / 4B P53 / 6A P89）",
        "printPage": 81,
        "pdfPage": 81,
        "sliceAsset": None,
        "why3DOr2D": "正方体叠放遮挡计数、俯视高度编码图与正/左/上正交相机无缝切换。",
    },
    {
        "id": "bsdb_6b_p02_revolve_solid",
        "phase": "Phase 2（二期3D旋转体与展开面扩展）",
        "engineType": "SOLID_REVOLVE_3D (Planned)",
        "bookId": "6B",
        "edition": "2013审定版",
        "unit": "第一单元 圆柱与圆锥",
        "lesson": "面的旋转 & 圆柱表面积展开（印刷P2~P6）",
        "printPage": 2,
        "pdfPage": 6,
        "sliceAsset": None,
        "why3DOr2D": "长方形/直角三角形/半圆绕轴360°扫掠成圆柱/圆锥/球，以及侧面沿高剪开化曲为直。",
    },
    {
        "id": "bsdb_1b_p02_make_ten_2d",
        "phase": "Phase 2（二期2D算理教具扩展）",
        "engineType": "MANIPULATIVE_2D (Planned)",
        "bookId": "1B",
        "edition": "2025春新课标版",
        "unit": "第一单元 20以内数与加法",
        "lesson": "古人计数 & 凑十法（印刷P2~P10）",
        "printPage": 2,
        "pdfPage": 6,
        "sliceAsset": None,
        "why3DOr2D": "说明书第4节原则：无需强上3D，用2D小棒捆绑与十格框平移即可清晰表达位值与凑十。",
    },
]


def sha256_prefix(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()[:16]


def inspect_pdf_via_engine(engine: Path, pdf_path: Path) -> Dict[str, Any]:
    out = subprocess.check_output([str(engine), "info", str(pdf_path)], text=True)
    return json.loads(out)


def find_book_spec(book_id_or_path: str) -> Optional[Dict[str, Any]]:
    key = book_id_or_path.strip().upper()
    for b in BOOKS_SPEC:
        if b["bookId"] == key or b["filename"] == book_id_or_path:
            return b
    return None


def cmd_build_manifest(corpus_dir: Path) -> None:
    engine = ensure_pdf_engine()
    books_out: List[Dict[str, Any]] = []
    total_pages = 0
    total_bytes = 0

    for spec in BOOKS_SPEC:
        pdf_path = corpus_dir / spec["filename"]
        if not pdf_path.exists():
            raise FileNotFoundError(f"Missing textbook PDF: {pdf_path}")

        info = inspect_pdf_via_engine(engine, pdf_path)
        actual_pages = info["pageCount"]
        if actual_pages != spec["expectedPdfPages"]:
            raise AssertionError(
                f"Page count mismatch on {spec['filename']}: expected {spec['expectedPdfPages']}, got {actual_pages}"
            )

        fsize = pdf_path.stat().st_size
        total_pages += actual_pages
        total_bytes += fsize

        units_enriched = []
        for u in spec["units"]:
            units_enriched.append(
                {
                    **u,
                    "pdfStartPage": u["printStart"] + spec["pdfPageOffsetFromPrint"],
                }
            )

        books_out.append(
            {
                "bookId": spec["bookId"],
                "order": spec["order"],
                "grade": spec["grade"],
                "gradeNum": spec["gradeNum"],
                "semester": spec["semester"],
                "filename": spec["filename"],
                "fileSizeBytes": fsize,
                "fileSizeMB": round(fsize / (1024 * 1024), 2),
                "sha256Prefix16": sha256_prefix(pdf_path),
                "pdfPages": actual_pages,
                "pageSizePt": [info["sampleWidthPt"], info["sampleHeightPt"]],
                "sourceType": spec["sourceType"],
                "sourceUrl": spec["sourceUrl"],
                "curriculumStandard": spec["curriculumStandard"],
                "editionLabel": spec["editionLabel"],
                "chiefEditors": spec["chiefEditors"],
                "pdfPageOffsetFromPrint": spec["pdfPageOffsetFromPrint"],
                "offsetNote": spec["offsetNote"],
                "completenessNote": spec["completenessNote"],
                "unitCount": len(units_enriched),
                "units": units_enriched,
            }
        )

    slices_dir = PROJECT_ROOT / "public" / "textbook_slices"
    slice_files = sorted([p.name for p in slices_dir.glob("*.png")]) if slices_dir.exists() else []

    manifest = {
        "schemaVersion": "1.0.0",
        "generatedAt": datetime.now().strftime("%Y-%m-%dT%H:%M:%S+08:00"),
        "publisher": "北师大版（北京师范大学出版社·新世纪小学数学）",
        "corpusDirectory": str(corpus_dir),
        "summary": {
            "totalBooks": len(books_out),
            "totalPdfPages": total_pages,
            "totalSizeMB": round(total_bytes / (1024 * 1024), 2),
            "newCurriculum2022Books": sum(1 for b in books_out if "2022年版" in b["curriculumStandard"]),
            "legacy2013ApprovedBooks": sum(1 for b in books_out if "2011年版" in b["curriculumStandard"]),
            "downloadFullPdfBooks": sum(1 for b in books_out if b["sourceType"] == "下载版完整PDF"),
            "onlineSynthesizedPdfBooks": sum(1 for b in books_out if b["sourceType"] == "在线阅读页合成PDF"),
            "extractedSliceAssetsCount": len(slice_files),
            "extractedSliceFiles": slice_files,
        },
        "books": books_out,
        "crossEditionMigrations": CROSS_EDITION_MIGRATIONS,
        "candidateMotherProblems": CANDIDATE_MOTHER_PROBLEMS,
    }

    manifest_path = PIPELINE_DIR / "bsdb_12books_manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    md_path = PIPELINE_DIR / "BSDB_COVERAGE_MAP.md"
    md_path.write_text(render_coverage_markdown(manifest), encoding="utf-8")
    print(f"[OK] Wrote {manifest_path} ({len(books_out)} books, {total_pages} pages)")
    print(f"[OK] Wrote {md_path}")


def render_coverage_markdown(manifest: Dict[str, Any]) -> str:
    s = manifest["summary"]
    lines: List[str] = [
        "# 北师大版小学数学 12 册教材资产清查与 3D/2D 动画母题图谱",
        "",
        f"- **清查生成时间**：`{manifest['generatedAt']}`",
        f"- **原始资产目录**：`{manifest['corpusDirectory']}`",
        f"- **清查规模**：共 **{s['totalBooks']} 册 PDF**，合计 **{s['totalPdfPages']} 页**（`{s['totalSizeMB']} MB`）",
        f"- **课标与版次构成**：**9 册** 2022 新课标第 5 版（2024~2026 审定/读本） + **3 册** 2013 审定第 4 版（现行四下、五下、六下过渡本）",
        f"- **文件形态与页码换算基准**：**5 册下载版完整 PDF**（`pdf_page = print_page + 4`）+ **7 册在线阅读合成 PDF**（无前置目录版权页，`pdf_page = print_page`）",
        f"- **已提取高清教材原页切片（`public/textbook_slices/`）**：共 **{s['extractedSliceAssetsCount']} 张**（保留原有 4 张 + 本次新增 4 张新课标代表切片）",
        "",
        "---",
        "",
        "## 1. 12 册教材逐册版次、页数与完整性核验总表",
        "",
        "| 册次ID | 年级学期 | PDF页数 | 课标与印次版本 | 来源形态 | 页码换算 (`PDF - 印刷`) | 缺页/印次复核备注 |",
        "|---|---|---:|---|---|---|---|",
    ]
    for b in manifest["books"]:
        off = f"`+{b['pdfPageOffsetFromPrint']}`"
        lines.append(
            f"| `{b['bookId']}` | {b['grade']}{b['semester']} | {b['pdfPages']} | {b['editionLabel']} | {b['sourceType']} | {off} | {b['completenessNote']} |"
        )

    lines.extend(
        [
            "",
            "---",
            "",
            "## 2. 2022 新课标版（2024~2026）vs 2013 审定版跨册迁移对照（关键教研发现）",
            "",
            "在逐页 Vision OCR 清查中，我们定位了新旧两代北师大教材的 **6 处核心跨册迁移与过渡重叠**，直接验证了 Popbook 数据库将「标准题及动画引擎 (`canonical_items`)」与「多版本教材页码锚点 (`textbook_mappings`)」分离设计的必要性：",
            "",
            "| 知识主题 | 2013 审定版（第 4 版）位置 | 2024~2026 新课标版（第 5 版）位置 | 对 Popbook 引擎与课程库的直接影响 |",
            "|---|---|---|---|",
        ]
    )
    for m in manifest["crossEditionMigrations"]:
        lines.append(
            f"| **{m['topic']}** | {m['edition2013']} | {m['edition2024_2026']} | {m['popbookImpact']} |"
        )

    lines.extend(
        [
            "",
            "---",
            "",
            "## 3. Popbook 首批（Phase 1）与二期（Phase 2）核心动画母题映射表",
            "",
            "| 母题ID | 阶段状态 | 驱动引擎 | 册次与版次 | 单元与课时 | 印刷页(PDF页) | 预览切片资产 | 3D/2D 教学任务价值 |",
            "|---|---|---|---|---|---|---|",
        ]
    )
    # Fix header column count (8 columns)
    lines[-1] = "|---|---|---|---|---|---|---|---|"
    for c in manifest["candidateMotherProblems"]:
        asset_str = f"`{c['sliceAsset']}`" if c["sliceAsset"] else "待二期切片"
        lines.append(
            f"| `{c['id']}` | {c['phase']} | `{c['engineType']}` | `{c['bookId']}` {c['edition']} | {c['unit']} · {c['lesson']} | P{c['printPage']} (PDF P{c['pdfPage']}) | {asset_str} | {c['why3DOr2D']} |"
        )

    lines.extend(
        [
            "",
            "---",
            "",
            "## 4. 12 册完整单元目录树（印刷起始页 / PDF 起始页双锚点）",
            "",
        ]
    )
    for b in manifest["books"]:
        lines.append(f"### {b['order']:02d}. {b['grade']}{b['semester']}（`{b['bookId']}` · {b['editionLabel']} · 共 {b['pdfPages']} 页）")
        for u in b["units"]:
            lines.append(f"- **{u['title']}** — 印刷第 `{u['printStart']}` 页（PDF 第 `{u['pdfStartPage']}` 页）")
        lines.append("")

    lines.extend(
        [
            "---",
            "",
            "## 5. 可复用扫描与切片流水线命令速查",
            "",
            "```bash",
            "# 1. 重新扫描校验全部 12 册 PDF 并刷新 bsdb_12books_manifest.json 与本报告",
            "python3 pipeline/bsdb_pipeline.py build-manifest",
            "",
            "# 2. 输入册次与印刷页码（自动按 +4 / +0 偏移换算 PDF 页），裁剪高清母题切片",
            "python3 pipeline/bsdb_pipeline.py slice 4A --print-page 92 \\",
            "  --crop 0.04,0.08,0.88,0.86 \\",
            "  --out public/textbook_slices/bsdb_4a_p92_jiuzhang_meet.png",
            "",
            "# 3. 对指定册次的 PDF 页码范围执行 Apple Vision 中文 OCR 提取",
            "python3 pipeline/bsdb_pipeline.py ocr 5A --pages 60-65",
            "```",
            "",
        ]
    )
    return "\n".join(lines)


def cmd_slice(args: argparse.Namespace) -> None:
    engine = ensure_pdf_engine()
    spec = find_book_spec(args.book)
    if spec:
        pdf_path = Path(args.corpus_dir) / spec["filename"]
        if args.print_page is not None:
            pdf_page = args.print_page + spec["pdfPageOffsetFromPrint"]
        elif args.pdf_page is not None:
            pdf_page = args.pdf_page
        else:
            raise ValueError("Must provide --print-page or --pdf-page")
    else:
        pdf_path = Path(args.book)
        if args.pdf_page is None:
            raise ValueError("When passing raw PDF path, must provide --pdf-page")
        pdf_page = args.pdf_page

    cmd = [str(engine), "slice", str(pdf_path), str(pdf_page), str(args.out), str(args.scale)]
    if args.crop:
        cmd.append(args.crop)
    subprocess.run(cmd, check=True)


def cmd_ocr(args: argparse.Namespace) -> None:
    engine = ensure_pdf_engine()
    spec = find_book_spec(args.book)
    pdf_path = (Path(args.corpus_dir) / spec["filename"]) if spec else Path(args.book)
    subprocess.run([str(engine), "ocr", str(pdf_path), args.pages], check=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Popbook BSDB 12-Book Textbook Scanner & Slicer Pipeline")
    parser.add_argument("--corpus-dir", default=str(DEFAULT_CORPUS_DIR), help="Path to BSDB 12 PDFs directory")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("build-manifest", help="Scan 12 PDFs and generate bsdb_12books_manifest.json & BSDB_COVERAGE_MAP.md")

    p_slice = sub.add_parser("slice", help="Render & crop a textbook page slice to PNG")
    p_slice.add_argument("book", help="Book ID (e.g. 1A, 3B, 4A, 5B) or PDF path")
    p_slice.add_argument("--print-page", type=int, default=None, help="Textbook printed page number")
    p_slice.add_argument("--pdf-page", type=int, default=None, help="1-based PDF page number")
    p_slice.add_argument("--out", required=True, help="Output PNG path")
    p_slice.add_argument("--scale", type=float, default=1.6, help="Render scale factor (default 1.6)")
    p_slice.add_argument("--crop", default=None, help="Normalized crop x,y,w,h (0..1 from top-left)")

    p_ocr = sub.add_parser("ocr", help="Run Apple Vision Chinese OCR on specified PDF pages")
    p_ocr.add_argument("book", help="Book ID (e.g. 1A, 5A) or PDF path")
    p_ocr.add_argument("--pages", default="1-5", help="1-based PDF page range, e.g. '1-6' or '79,83,92'")

    args = parser.parse_args()
    if args.command == "build-manifest":
        cmd_build_manifest(Path(args.corpus_dir))
    elif args.command == "slice":
        cmd_slice(args)
    elif args.command == "ocr":
        cmd_ocr(args)


if __name__ == "__main__":
    main()
