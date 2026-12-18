export function decisionShareBucket(part: number, total: number): '0' | '不到一成' | '一成到一半' | '过半' | '全部' {
    if (total <= 0 || part <= 0) return '0';
    if (part >= total) return '全部';
    const share = part / total;
    if (share < 0.1) return '不到一成';
    if (share <= 0.5) return '一成到一半';
    return '过半';
}
