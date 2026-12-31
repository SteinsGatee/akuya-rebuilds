<?php
function bonus(int $amount, int $tier): int {
    if ($amount <= 0) { return 0; }
    $ratio = $tier >= 2 ? 5 : 2;
    return intdiv($amount * $ratio, 100);
}
