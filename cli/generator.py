import secrets 
import string 

LOWERCASE = string.ascii_lowercase
UPPERCASE = string.ascii_uppercase
DIGITS = string.digits 
SYMBOLS = "!@#$%^&*()-_=+[]{};:,.?"

MIN_LENGTH = 12 

def generate_password(length: int = 20) -> str: 
    if length < MIN_LENGTH: 
        raise ValueError(f"Password Length must be at least {MIN_LENGTH}")
    
    groups = [LOWERCASE, UPPERCASE, DIGITS, SYMBOLS]
    chars = [secrets.choice(group) for group in groups]
    all_chars = "".join(groups)
    chars += [secrets.choice(all_chars) for i in range(length - len(chars)) ]
    secrets.SystemRandom().shuffle(chars)
    return "".join(chars)

def check_strength(password: str) -> tuple[str, list[str]]: 
    problems: list[str] = []
    
    # Rule 1: The passwor must have 12 or more characters
    if len(password) < MIN_LENGTH:
        problems.append(f"Shorter than {MIN_LENGTH} characters.")
    
    #counts how many of the four groups appear in the password
    group_count = sum(
        any(password_char in group for password_char in password)
        for group in (LOWERCASE, UPPERCASE, DIGITS, SYMBOLS)
    )
    # Rule 2: The password must use a least 3 kinds of characters
    if group_count < 3: 
        problems.append("Uses fewer than 3 kinds of characters (lowercase, uppercase, digits, symbols).")
    
    #Rule 3: The password should not have that many repeated characters like having aaaaa something like that 
    if len(set(password)) <= 2: 
        problems.append("Uses almost the same character over and over")
    if not problems: 
        return "strong", problems 
    if len(problems) == 1: 
        return "okay", problems
    
    return "weak", problems
    